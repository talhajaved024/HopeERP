import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import {
  DONOR_ACCESS_CODE_MAX_ATTEMPTS,
  type VendorLogin,
  type VendorSession,
  type VendorSetup,
  type VendorSetupCheck,
  type VendorSetupCheckResult,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { vendorAccessCodes, vendorAccounts, vendors, vendorSessions } from "../../db/tables";
import { audit, withAuditTx } from "../../db/tx";
import { hashPassword, randomToken, sha256, verifyDummyPassword, verifyPassword } from "../../lib/crypto";
import { addDays, addMinutes, toIso } from "../../lib/dates";
import { isBreachedPassword } from "../../lib/hibp";
import { HttpProblem, unauthorized, validationFailed } from "../../lib/problem";
import { signVendorAccess } from "../../lib/tokens";
import { limitLogin, limitPasswordReset } from "../../middleware/rate-limit";
import { isLocked, LOCKOUT_THRESHOLD, lockoutMinutes, type ReqCtx } from "../donor-portal/service";
import { accessCodeLookup } from "../donors/contacts";
import { recordSecurityEvent } from "../security/monitor";

/**
 * Vendor sign-in (migration 0067): the Vendor ID and a password the vendor chose with a one-time code from a
 * manager. The same rules as donor sign-in: 5 wrong passwords lock the account, one answer for every refusal,
 * refresh tokens that work once. A vendor who is switched off, or whose access was removed, is out at once.
 */
export const VENDOR_REFRESH_TTL_DAYS = 30;

export interface IssuedVendorSession {
  access: string;
  refresh: string;
  vendor: VendorSession;
}

const refused = () => unauthorized("The Vendor ID or password is not correct");
const invalidCode = () =>
  validationFailed(
    [{ path: "code", message: "This Vendor ID and code do not match, or the code has expired. Ask HOPE Club for a new code." }],
    "The setup code was not accepted",
  );

const event = (action: string, vendorId: string, ip: string | null, data?: Record<string, unknown>) => ({
  action,
  actorId: null,
  ip,
  tableName: "vendors",
  recordId: vendorId,
  ...(data ? { data } : {}),
});

interface VendorAccount extends VendorSession {
  passwordHash: string;
  lockedUntil: string | null;
}

/**
 * Every transaction that starts or ends sessions holds the account's row first. A sign-in or refresh that runs
 * beside a password reset then waits for it, and sees the new password and the ended sessions.
 */
export const lockAccount = (tx: Executor, vendorId: string) => tx.select({ id: vendorAccounts.vendorId }).from(vendorAccounts).where(eq(vendorAccounts.vendorId, vendorId)).for("update");

/** The account, while the vendor is switched on and still has access. */
async function openAccount(ex: Executor, where: { vendorCode: string } | { vendorId: string }): Promise<VendorAccount | undefined> {
  const [row] = await ex
    .select({
      vendorId: vendors.id,
      vendorCode: vendors.vendorCode,
      name: vendors.name,
      passwordHash: vendorAccounts.passwordHash,
      lockedUntil: vendorAccounts.lockedUntil,
    })
    .from(vendorAccounts)
    .innerJoin(vendors, eq(vendors.id, vendorAccounts.vendorId))
    .where(
      and(
        "vendorCode" in where ? eq(vendors.vendorCode, where.vendorCode) : eq(vendors.id, where.vendorId),
        eq(vendors.isActive, true),
        eq(vendorAccounts.isActive, true),
      ),
    );
  return row;
}

async function issueSession(tx: Executor, account: VendorSession, familyId: string, ctx: ReqCtx, expiresAt: Date): Promise<IssuedVendorSession> {
  const refresh = randomToken();
  await tx.insert(vendorSessions).values({
    vendorId: account.vendorId,
    familyId,
    tokenHash: sha256(refresh),
    expiresAt: expiresAt.toISOString(),
    userAgent: ctx.ua,
    ipAddress: ctx.ip,
  });
  const { vendorId, vendorCode, name } = account;
  return { access: await signVendorAccess({ sub: vendorId, sid: familyId }), refresh, vendor: { vendorId, vendorCode, name } };
}

async function startSession(tx: Executor, account: VendorSession, ctx: ReqCtx, method: "password" | "setup_code"): Promise<IssuedVendorSession> {
  await tx.update(vendorAccounts).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: sql`now()` }).where(eq(vendorAccounts.vendorId, account.vendorId));
  await audit(tx, event("VENDOR_LOGIN", account.vendorId, ctx.ip, { method }));
  return issueSession(tx, account, randomUUID(), ctx, addDays(new Date(), VENDOR_REFRESH_TTL_DAYS));
}

const revokeWhere = (tx: Executor, column: typeof vendorSessions.familyId | typeof vendorSessions.vendorId | typeof vendorSessions.id, value: string) =>
  tx.update(vendorSessions).set({ revokedAt: sql`now()` }).where(and(eq(column, value), isNull(vendorSessions.revokedAt)));
/** Signs a vendor out everywhere. */
export const revokeAllSessions = (tx: Executor, vendorId: string) => revokeWhere(tx, vendorSessions.vendorId, vendorId);

export async function login(body: VendorLogin, ctx: ReqCtx): Promise<IssuedVendorSession> {
  await limitLogin(ctx.ip, `vendor:${body.vendorCode}`);
  const account = await openAccount(db, { vendorCode: body.vendorCode });
  if (!account || isLocked(account, new Date())) {
    // Same work and same answer as a wrong password.
    await verifyDummyPassword(body.password);
    throw refused();
  }
  if (!(await verifyPassword(account.passwordHash, body.password))) {
    await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
      const [row] = await tx
        .update(vendorAccounts)
        .set({ failedLogins: sql`${vendorAccounts.failedLogins} + 1` })
        .where(eq(vendorAccounts.vendorId, account.vendorId))
        .returning({ failed: vendorAccounts.failedLogins });
      const failed = row?.failed ?? 0;
      if (failed >= LOCKOUT_THRESHOLD) {
        await tx.update(vendorAccounts).set({ lockedUntil: addMinutes(new Date(), lockoutMinutes(failed)).toISOString() }).where(eq(vendorAccounts.vendorId, account.vendorId));
        recordSecurityEvent({ kind: "account_locked", ip: ctx.ip, target: account.vendorCode, userAgent: ctx.ua, detail: `${failed} failed vendor sign-ins` });
      }
      await audit(tx, event("VENDOR_LOGIN_FAILED", account.vendorId, ctx.ip));
    });
    throw refused();
  }
  return withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    await lockAccount(tx, account.vendorId);
    // Changed, or closed, since the password was compared.
    if ((await openAccount(tx, { vendorId: account.vendorId }))?.passwordHash !== account.passwordHash) throw refused();
    return startSession(tx, account, ctx, "password");
  });
}

export async function rotateRefresh(rawToken: string | undefined, ctx: ReqCtx): Promise<IssuedVendorSession> {
  if (!rawToken) throw unauthorized();
  // Returned (not thrown) from the transaction, so revoking a reused family is committed first.
  const session = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const token = eq(vendorSessions.tokenHash, sha256(rawToken));
    const [owner] = await tx.select({ vendorId: vendorSessions.vendorId }).from(vendorSessions).where(token);
    if (!owner) return undefined;
    await lockAccount(tx, owner.vendorId);
    const [current] = await tx.select().from(vendorSessions).where(token).for("update");
    if (!current) return undefined;
    if (current.revokedAt !== null) {
      await revokeWhere(tx, vendorSessions.familyId, current.familyId);
      await audit(tx, event("VENDOR_REFRESH_REUSE", current.vendorId, ctx.ip));
      recordSecurityEvent({ kind: "token_reuse", ip: ctx.ip, target: `vendor ${current.vendorId}`, userAgent: ctx.ua, detail: "revoked vendor refresh token presented again" });
      return undefined;
    }
    await revokeWhere(tx, vendorSessions.id, current.id);
    const expiresAt = new Date(toIso(current.expiresAt));
    const account = expiresAt > new Date() ? await openAccount(tx, { vendorId: current.vendorId }) : undefined;
    // The family keeps the expiry it got at sign-in; rotation never extends it.
    return account && issueSession(tx, account, current.familyId, ctx, expiresAt);
  });
  if (!session) throw unauthorized("Session expired");
  return session;
}

export async function logout(rawToken: string | undefined, ctx: ReqCtx): Promise<void> {
  if (!rawToken) return;
  await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const [session] = await tx.select().from(vendorSessions).where(eq(vendorSessions.tokenHash, sha256(rawToken))).for("update");
    if (!session) return;
    await revokeWhere(tx, vendorSessions.familyId, session.familyId);
    await audit(tx, event("VENDOR_LOGOUT", session.vendorId, ctx.ip));
  });
}

/** Checked on every request: signing out, removing the access or switching the vendor off works at once. */
export async function isLive(familyId: string, vendorId: string): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT 1 FROM app.vendor_accounts a JOIN app.vendors v ON v.id = a.vendor_id
    WHERE a.vendor_id = ${vendorId}::uuid AND a.is_active AND v.is_active
      AND EXISTS (SELECT 1 FROM app.vendor_sessions s WHERE s.family_id = ${familyId}::uuid AND s.vendor_id = a.vendor_id AND s.revoked_at IS NULL)`);
  return result.rows.length > 0;
}

export async function me(vendorId: string): Promise<VendorSession> {
  const account = await openAccount(db, { vendorId });
  if (!account) throw unauthorized();
  return { vendorId, vendorCode: account.vendorCode, name: account.name };
}

// ---------- First sign-in, and a forgotten password: the manager's code ----------

const liveCode = (vendorId: string) =>
  and(eq(vendorAccessCodes.vendorId, vendorId), isNull(vendorAccessCodes.usedAt), isNull(vendorAccessCodes.revokedAt), gt(vendorAccessCodes.expiresAt, sql`now()`));

interface CheckedCode {
  vendor: VendorSession;
  codeId: string;
  expiresAt: string;
}

/** A wrong code is counted (the fifth cancels it) and committed before the refusal; every refusal looks the same. */
async function checkCode(body: VendorSetupCheck, ctx: ReqCtx): Promise<CheckedCode> {
  await limitPasswordReset(ctx.ip);
  await limitLogin(ctx.ip, `vendor-setup:${body.vendorCode}`);
  const checked = await withAuditTx({ id: null, ip: ctx.ip }, async (tx): Promise<CheckedCode | undefined> => {
    const [vendor] = await tx
      .select({ vendorId: vendors.id, vendorCode: vendors.vendorCode, name: vendors.name })
      .from(vendors)
      .where(and(eq(vendors.vendorCode, body.vendorCode), eq(vendors.isActive, true)));
    const [live] = vendor ? await tx.select().from(vendorAccessCodes).where(liveCode(vendor.vendorId)).for("update") : [];
    if (!vendor || !live) return undefined;
    if (timingSafeEqual(Buffer.from(live.codeHash), accessCodeLookup(body.code))) return { vendor, codeId: live.id, expiresAt: toIso(live.expiresAt) };
    const tries = live.attempts + 1;
    const cancelled = tries >= DONOR_ACCESS_CODE_MAX_ATTEMPTS;
    await tx.update(vendorAccessCodes).set({ attempts: tries, ...(cancelled ? { revokedAt: sql`now()` } : {}) }).where(eq(vendorAccessCodes.id, live.id));
    await audit(tx, event("VENDOR_SETUP_FAILED", vendor.vendorId, ctx.ip, { tries, cancelled }));
    return undefined;
  });
  if (checked) return checked;
  recordSecurityEvent({ kind: "login_failed", ip: ctx.ip, target: body.vendorCode, userAgent: ctx.ua, detail: "wrong vendor setup code" });
  throw invalidCode();
}

export async function checkSetup(body: VendorSetupCheck, ctx: ReqCtx): Promise<VendorSetupCheckResult> {
  const { vendor, expiresAt } = await checkCode(body, ctx);
  return { name: vendor.name, expiresAt };
}

/** Uses the code up, sets the password (a first or a new one), signs out every other device and signs in. */
export async function completeSetup(body: VendorSetup, ctx: ReqCtx): Promise<IssuedVendorSession> {
  const { vendor, codeId } = await checkCode(body, ctx);
  if (await isBreachedPassword(body.password))
    throw validationFailed([{ path: "password", message: "This password has appeared in a data breach. Choose a different one." }]);
  const passwordHash = await hashPassword(body.password);
  return withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    // A parallel request may have used the code since it was checked.
    const used = await tx.update(vendorAccessCodes).set({ usedAt: sql`now()` }).where(and(eq(vendorAccessCodes.id, codeId), liveCode(vendor.vendorId))).returning({ id: vendorAccessCodes.id });
    if (used.length === 0) throw invalidCode();
    await tx
      .insert(vendorAccounts)
      .values({ vendorId: vendor.vendorId, passwordHash })
      .onConflictDoUpdate({ target: vendorAccounts.vendorId, set: { passwordHash, isActive: true, failedLogins: 0, lockedUntil: null, updatedAt: sql`now()` } });
    await revokeAllSessions(tx, vendor.vendorId);
    await audit(tx, event("VENDOR_SETUP_COMPLETED", vendor.vendorId, ctx.ip));
    return startSession(tx, vendor, ctx, "setup_code");
  });
}

export const projectClosed = () =>
  new HttpProblem({ status: 409, slug: "project-closed", title: "This project was cancelled", detail: "Nothing more can be sent for a cancelled project." });
