import { randomInt, randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { generateSecret, generateURI, verify as verifyTotp } from "otplib";
import {
  PASSWORD_RESET_TTL_MINUTES as RESET_TTL_MINUTES,
  TOTP_TOLERANCE_SECONDS,
  type AuthSession,
  type ChangePassword,
  type ForgotPasswordBody,
  type InviteAccept,
  type InviteStatus,
  type LoginBody,
  type MeResponse,
  type MfaBody,
  type MfaEnrollResponse,
  type ResetPasswordBody,
  type SessionUser,
} from "@hope/shared";
import { dataScopeOf, hasPermission, isSuperRole, permissionsOf, requiresMfa, roleLabel } from "../lookups/catalog";
import { avatarUrl } from "../users/avatars";
import { recordSecurityEvent } from "../security/monitor";
import { getEnv } from "../../config/env";
import { db, type Executor } from "../../db/client";
import { audit, withAuditTx } from "../../db/tx";
import {
  decryptField,
  encryptField,
  hashPassword,
  randomToken,
  sha256,
  verifyDummyPassword,
  verifyPassword,
} from "../../lib/crypto";
import { addDays, addMinutes, toIso } from "../../lib/dates";
import { isBreachedPassword } from "../../lib/hibp";
import { logger } from "../../lib/logger";
import { drainJobs, enqueue } from "../../jobs/queue";
import type { EmailJob } from "../receipts/service";
import { conflict, notFound, unauthorized, validationFailed } from "../../lib/problem";
import { signAccess, signMfaTicket, verifyMfaTicket } from "../../lib/tokens";
import {
  limitLogin,
  limitMfa,
  limitPasswordChange,
  limitPasswordReset,
} from "../../middleware/rate-limit";
import * as repo from "./repository";
import type { UserRow } from "./repository";

export interface ReqCtx {
  ip: string | null;
  ua: string | null;
}

/** What the controller turns into cookies. */
export interface IssuedSession {
  access: string;
  refresh: string;
  user: SessionUser;
}

export const REFRESH_TTL_DAYS = 7;
const REFRESH_IDLE_MINUTES = 12 * 60;
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MAX_MINUTES = 15;
const RECOVERY_CODE_COUNT = 10;
const TOTP_ISSUER = "HOPE Club ERP";

/** One message for every credential failure: unknown email, wrong password, locked, inactive. */
const invalidCredentials = () => unauthorized("Invalid email or password");
const invalidCode = () => unauthorized("Invalid or expired code");

async function toSessionUser(user: UserRow, mfa: boolean): Promise<SessionUser> {
  const [label, avatar] = await Promise.all([roleLabel(user.effectiveRole), avatarUrl(user.avatarKey)]);
  return { id: user.id, email: user.email, fullName: user.fullName, role: user.effectiveRole, roleLabel: label, avatarUrl: avatar, mfa };
}

function isLocked(user: UserRow, now: Date): boolean {
  return user.lockedUntil !== null && new Date(toIso(user.lockedUntil)) > now;
}

/** 5th failure → 1 min, then 2, 4, 8, capped at 15 min. */
function lockoutMinutes(failedLogins: number): number {
  return Math.min(2 ** Math.min(failedLogins - LOCKOUT_THRESHOLD, 10), LOCKOUT_MAX_MINUTES);
}

// ---------- Sessions --------------------------------------------------

async function issueSession(
  ex: Executor,
  user: UserRow,
  familyId: string,
  mfa: boolean,
  ctx: ReqCtx,
  expiresAt: Date,
): Promise<IssuedSession> {
  const refresh = randomToken();
  await repo.insertSession(ex, {
    userId: user.id,
    familyId,
    tokenHash: sha256(refresh),
    expiresAt,
    userAgent: ctx.ua,
    ipAddress: ctx.ip,
  });
  const access = await signAccess({ sub: user.id, role: user.effectiveRole, sid: familyId, mfa });
  return { access, refresh, user: await toSessionUser(user, mfa) };
}

function startSession(user: UserRow, mfa: boolean, ctx: ReqCtx): Promise<IssuedSession> {
  return withAuditTx({ id: user.id, ip: ctx.ip }, async (tx) => {
    await repo.markLoggedIn(tx, user.id);
    await audit(tx, { action: "AUTH_LOGIN", actorId: user.id, ip: ctx.ip, data: { mfa } });
    return issueSession(tx, user, randomUUID(), mfa, ctx, addDays(new Date(), REFRESH_TTL_DAYS));
  });
}

// ---------- Login -----------------------------------------------------

export type LoginResult =
  | { mfaRequired: false; session: IssuedSession }
  | { mfaRequired: true; ticket: string; enrollmentRequired: boolean };

export async function login(body: LoginBody, ctx: ReqCtx): Promise<LoginResult> {
  await limitLogin(ctx.ip, body.email);

  const user = await repo.findUserByEmail(db, body.email);
  if (!user || !user.isActive || isLocked(user, new Date())) {
    // Same work and same response as a wrong password.
    await verifyDummyPassword(body.password);
    throw invalidCredentials();
  }

  if (user.passwordHash === null) {
    // Invited, and the invitation not accepted yet: no password exists, so none can match.
    await verifyDummyPassword(body.password);
    throw invalidCredentials();
  }
  if (!(await verifyPassword(user.passwordHash, body.password))) {
    await withAuditTx({ id: user.id, ip: ctx.ip }, async (tx) => {
      const failed = await repo.incrementFailedLogins(tx, user.id);
      if (failed >= LOCKOUT_THRESHOLD) {
        await repo.setLockedUntil(tx, user.id, addMinutes(new Date(), lockoutMinutes(failed)));
        recordSecurityEvent({ kind: "account_locked", ip: ctx.ip, target: user.email, userAgent: ctx.ua, detail: `${failed} failed sign-ins` });
      }
      await audit(tx, { action: "AUTH_LOGIN_FAILED", actorId: user.id, ip: ctx.ip });
    });
    throw invalidCredentials();
  }

  return afterPassword(user, ctx);
}

/** The password step is done: on to two-step verification, or straight in for a role without it. */
async function afterPassword(user: UserRow, ctx: ReqCtx): Promise<LoginResult> {
  const enrolled = user.totpSecretEnc !== null;
  if (enrolled || (await requiresMfa(user.effectiveRole))) {
    return {
      mfaRequired: true,
      ticket: await signMfaTicket(user.id),
      enrollmentRequired: !enrolled,
    };
  }
  return { mfaRequired: false, session: await startSession(user, false, ctx) };
}

// ---------- Invitations (Admin → Users → Invite) ------------------------

const invalidInvite = () =>
  validationFailed([{ path: "token", message: "This invitation link is invalid or has expired. Ask whoever invited you to send it again." }]);

/** Whether an invitation link still works, and for whom. Read-only; one answer for every failure. */
export async function checkInvite(token: string, ctx: ReqCtx): Promise<InviteStatus> {
  await limitPasswordReset(ctx.ip);
  const row = await repo.findUsableResetToken(db, sha256(token), "invite");
  if (!row || row.hasPassword) throw invalidInvite();
  return { email: row.email, fullName: row.fullName, roleLabel: await roleLabel(row.role), expiresAt: toIso(row.expiresAt) };
}

/**
 * The invited person chooses their password. Using the link uses up every other link the user
 * has; the user then continues as after a password sign-in (owner's decision: straight on to
 * setting up two-step verification).
 */
export async function acceptInvite(body: InviteAccept, ctx: ReqCtx): Promise<LoginResult> {
  await limitPasswordReset(ctx.ip);
  const tokenHash = sha256(body.token);
  const usable = await repo.findUsableResetToken(db, tokenHash, "invite");
  if (!usable || usable.hasPassword) throw invalidInvite();
  if (await isBreachedPassword(body.password)) {
    throw validationFailed([{ path: "password", message: "This password has appeared in a data breach. Choose a different one." }]);
  }
  const passwordHash = await hashPassword(body.password);
  const user = await withAuditTx({ id: usable.userId, ip: ctx.ip }, async (tx) => {
    const token = await repo.findResetTokenForUpdate(tx, tokenHash, "invite");
    if (!token || token.usedAt !== null || new Date(toIso(token.expiresAt)) <= new Date()) return null;
    const found = await repo.findUserById(tx, token.userId);
    if (!found || !found.isActive || found.passwordHash !== null) return null;
    await repo.setPasswordHash(tx, found.id, passwordHash);
    await repo.consumeResetTokens(tx, found.id);
    await audit(tx, { action: "AUTH_INVITE_ACCEPTED", actorId: found.id, ip: ctx.ip, tableName: "users", recordId: found.id });
    return { ...found, passwordHash };
  });
  if (!user) throw invalidInvite();
  return afterPassword(user, ctx);
}

// ---------- MFA -------------------------------------------------------

async function userForTicket(ticket: string) {
  const claims = await verifyMfaTicket(ticket);
  if (!claims) throw invalidCode();
  const user = await repo.findUserById(db, claims.sub);
  if (!user || !user.isActive) throw invalidCode();
  return { claims, user };
}

/**
 * A QR code of the otpauth URL for authenticator apps to scan: SVG (sharp at any size, no image
 * library in the portal), medium error correction, a one-module quiet zone (the portal frames it
 * on white). Dark modules in the brand's deep navy; most scanners need dark on light.
 */
async function qrDataUri(text: string): Promise<string> {
  const svg = await QRCode.toString(text, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 1,
    color: { dark: "#0A2A5C", light: "#FFFFFF" },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/**
 * First-time TOTP setup for a user who passed the password step. The new secret is not stored
 * yet: it travels encrypted inside a fresh ticket and is persisted only once a code generated
 * from it is confirmed at POST /auth/mfa.
 */
export async function enrollMfa(ticket: string): Promise<MfaEnrollResponse> {
  const { user } = await userForTicket(ticket);
  if (user.totpSecretEnc !== null) throw conflict("Multi-factor authentication is already set up");

  const secret = generateSecret();
  const otpauthUrl = generateURI({ issuer: TOTP_ISSUER, label: user.email, secret });
  return {
    ticket: await signMfaTicket(user.id, encryptField(secret).toString("base64")),
    secret,
    otpauthUrl,
    qrCode: await qrDataUri(otpauthUrl),
  };
}

/**
 * The time step of `code` when it is valid for `secret` (within TOTP_TOLERANCE_SECONDS of clock
 * difference: a code works that long after it expired, the next one that long early) and
 * later than `afterStep`; otherwise null. A code is single-use (RFC 6238 §5.2): the step of the
 * last accepted code is passed as `afterStep`, and `repo.claimMfa` records the new one atomically.
 */
export async function totpStep(
  secret: string,
  code: string,
  afterStep: number | null,
  /** Unix seconds to check against; only tests pass it. */
  epoch?: number,
): Promise<number | null> {
  const result = await verifyTotp({
    secret,
    token: code,
    ...(epoch !== undefined ? { epoch } : {}),
    epochTolerance: TOTP_TOLERANCE_SECONDS,
    ...(afterStep !== null ? { afterTimeStep: afterStep } : {}),
  });
  return result.valid && "timeStep" in result ? result.timeStep : null;
}

/** 31 characters without look-alikes (no i, l, o, 0, 1). */
export const RECOVERY_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/**
 * Ten "xxxxx-xxxxx" codes. Each character is drawn uniformly with `randomInt` (rejection
 * sampling), so no character is likelier than another (security audit L4: `byte % 31` was biased).
 */
export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const chars = Array.from({ length: 10 }, () => RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)]).join("");
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

async function consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
  const normalised = code.toLowerCase();
  for (const candidate of await repo.listUnusedRecoveryCodes(db, userId)) {
    if (await verifyPassword(candidate.codeHash, normalised)) {
      return repo.markRecoveryCodeUsed(db, candidate.id);
    }
  }
  return false;
}

export interface MfaResult {
  session: IssuedSession;
  recoveryCodes?: string[];
}

export async function completeMfa(body: MfaBody, ctx: ReqCtx): Promise<MfaResult> {
  const { claims, user } = await userForTicket(body.ticket);
  await limitMfa(user.id);

  const isTotp = /^\d{6}$/.test(body.code);
  let recoveryCodes: string[] | undefined;
  const failed = async () => {
    await audit(db, { action: "AUTH_MFA_FAILED", actorId: user.id, ip: ctx.ip });
    return invalidCode();
  };
  // A used code, or a ticket from before the last completed sign-in, is refused like a wrong code.
  const claim = async (step: number | null) => {
    if (!(await repo.claimMfa(db, user.id, claims.jti, step))) throw await failed();
  };

  if (user.totpSecretEnc !== null) {
    if (isTotp) {
      const step = await totpStep(decryptField(user.totpSecretEnc), body.code, await repo.lastTotpStep(db, user.id));
      if (step === null) throw await failed();
      await claim(step);
    } else {
      // Recovery codes are single-use by themselves; the claim still spends the ticket.
      if (!(await consumeRecoveryCode(user.id, body.code))) throw await failed();
      await claim(null);
    }
  } else {
    // Enrolment confirmation: the ticket must carry the pending secret from /auth/mfa/enroll.
    if (!claims.pendingSecret || !isTotp) throw invalidCode();
    const pendingEnc = Buffer.from(claims.pendingSecret, "base64");
    const step = await totpStep(decryptField(pendingEnc), body.code, null);
    if (step === null) throw await failed();
    await claim(step);
    recoveryCodes = generateRecoveryCodes();
    const hashes = await Promise.all(recoveryCodes.map((c) => hashPassword(c)));
    await withAuditTx({ id: user.id, ip: ctx.ip }, async (tx) => {
      await repo.setTotpSecret(tx, user.id, pendingEnc);
      await repo.replaceRecoveryCodes(tx, user.id, hashes);
      await audit(tx, { action: "AUTH_MFA_ENROLLED", actorId: user.id, ip: ctx.ip });
    });
  }

  const session = await startSession(user, true, ctx);
  return recoveryCodes ? { session, recoveryCodes } : { session };
}

// ---------- Refresh rotation + reuse detection ------------------------

export async function rotateRefresh(
  rawToken: string | undefined,
  ctx: ReqCtx,
): Promise<IssuedSession> {
  if (!rawToken) throw unauthorized();
  const hash = sha256(rawToken);

  // The outcome is returned (not thrown) from the transaction so that revoking a reused
  // family and its audit entry are committed before the 401 is raised.
  const outcome = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const current = await repo.findSessionByHashForUpdate(tx, hash);
    if (!current) return { ok: false as const, reason: "Authentication is required" };

    if (current.revokedAt !== null) {
      await repo.revokeFamily(tx, current.familyId);
      await audit(tx, { action: "AUTH_REFRESH_REUSE", actorId: current.userId, ip: ctx.ip });
      const owner = await repo.findUserById(tx, current.userId);
      recordSecurityEvent({ kind: "token_reuse", ip: ctx.ip, target: owner?.email ?? current.userId, userAgent: ctx.ua, detail: "revoked refresh token presented again" });
      return { ok: false as const, reason: "Session revoked" };
    }

    const now = new Date();
    const expiresAt = new Date(toIso(current.expiresAt));
    const idleSince = new Date(toIso(current.createdAt));
    const user = await repo.findUserById(tx, current.userId);
    if (
      expiresAt <= now ||
      addMinutes(idleSince, REFRESH_IDLE_MINUTES) <= now ||
      !user ||
      !user.isActive
    ) {
      await repo.revokeSessionById(tx, current.id);
      return { ok: false as const, reason: "Session expired" };
    }

    // A user with a TOTP secret can only ever have obtained a session through the MFA step.
    const mfa = user.totpSecretEnc !== null;
    // A session without two-step for a role that now requires it (the role was changed, or the
    // requirement was switched on) would only be refused on every request: end it, so the user
    // signs in again and sets up an authenticator.
    if (!mfa && (await requiresMfa(user.effectiveRole))) {
      await repo.revokeFamily(tx, current.familyId);
      return { ok: false as const, reason: "Two-step verification is now required" };
    }

    await repo.revokeSessionById(tx, current.id);
    // The family keeps its absolute 7-day expiry; each rotation restarts the 12-hour idle clock.
    const session = await issueSession(tx, user, current.familyId, mfa, ctx, expiresAt);
    return { ok: true as const, session };
  });

  if (!outcome.ok) throw unauthorized(outcome.reason);
  return outcome.session;
}

// ---------- Logout ----------------------------------------------------

/** Revokes the session family of the presented refresh token. Idempotent. */
export async function logout(rawToken: string | undefined, ctx: ReqCtx): Promise<void> {
  if (!rawToken) return;
  await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const session = await repo.findSessionByHashForUpdate(tx, sha256(rawToken));
    if (!session) return;
    await repo.revokeFamily(tx, session.familyId);
    await audit(tx, { action: "AUTH_LOGOUT", actorId: session.userId, ip: ctx.ip });
  });
}

export async function logoutAll(userId: string, ctx: ReqCtx): Promise<void> {
  await withAuditTx({ id: userId, ip: ctx.ip }, async (tx) => {
    await repo.revokeAllForUser(tx, userId);
    await audit(tx, { action: "AUTH_LOGOUT_ALL", actorId: userId, ip: ctx.ip });
  });
}

// ---------- Password reset --------------------------------------------

const background = new Set<Promise<void>>();

/** Lets tests wait for work that is deliberately detached from the HTTP response. */
export async function flushBackground(): Promise<void> {
  await Promise.all([...background]);
  await drainJobs();
}

/**
 * Always resolves the same way whether or not the account exists; the token work happens after
 * the response so timing does not reveal which emails are registered.
 */
export async function forgotPassword(body: ForgotPasswordBody, ctx: ReqCtx): Promise<void> {
  await limitPasswordReset(ctx.ip);
  const task = (async () => {
    const user = await repo.findUserByEmail(db, body.email);
    if (!user || !user.isActive) return;
    const token = randomToken();
    await repo.insertResetToken(db, user.id, sha256(token), addMinutes(new Date(), RESET_TTL_MINUTES));
    await audit(db, { action: "AUTH_PASSWORD_RESET_REQUESTED", actorId: user.id, ip: ctx.ip });
    const link = `${getEnv().portalUrl}/reset-password?token=${encodeURIComponent(token)}`;
    // Delivery is the email job's work. The payload holds a single-use link, so the job is
    // dropped from the queue as soon as it has been sent.
    await enqueue<EmailJob>(
      "email",
      {
        kind: "plain",
        to: user.email,
        subject: "Reset your HOPE Club ERP password",
        text:
          `Hello ${user.fullName},\n\n` +
          `Use the link below to choose a new password. It works once and expires in ` +
          `${RESET_TTL_MINUTES} minutes.\n\n${link}\n\n` +
          `If you did not ask for this, you can ignore this email.`,
      },
      { ownerId: null, discardOnComplete: true },
    );
  })()
    .catch((err: unknown) => logger.error({ err }, "password reset request failed"))
    .finally(() => background.delete(task));
  background.add(task);
}

/**
 * Whether a reset link can still be used, and until when — so the page can say "expired" the
 * moment it opens instead of after the user has typed a new password. Read-only: the link is
 * not used up. Unknown, used, expired and inactive-account links all get the same answer.
 */
export async function checkResetToken(token: string, ctx: ReqCtx): Promise<{ expiresAt: string }> {
  await limitPasswordReset(ctx.ip);
  const row = await repo.findUsableResetToken(db, sha256(token));
  if (!row) throw validationFailed([{ path: "token", message: "This reset link is invalid or has expired" }]);
  return { expiresAt: toIso(row.expiresAt) };
}

export async function resetPassword(body: ResetPasswordBody, ctx: ReqCtx): Promise<void> {
  await limitPasswordReset(ctx.ip);
  const invalidToken = () =>
    validationFailed([{ path: "token", message: "This reset link is invalid or has expired" }]);

  if (await isBreachedPassword(body.password)) {
    throw validationFailed([
      {
        path: "password",
        message: "This password has appeared in a data breach. Choose a different one.",
      },
    ]);
  }
  const passwordHash = await hashPassword(body.password);
  const tokenHash = sha256(body.token);

  const row = await db.transaction((tx) => repo.findResetTokenForUpdate(tx, tokenHash));
  if (!row) throw invalidToken();

  const ok = await withAuditTx({ id: row.userId, ip: ctx.ip }, async (tx) => {
    const token = await repo.findResetTokenForUpdate(tx, tokenHash);
    if (!token || token.usedAt !== null || new Date(toIso(token.expiresAt)) <= new Date()) {
      return false;
    }
    const user = await repo.findUserById(tx, token.userId);
    if (!user || !user.isActive) return false;
    await repo.setPasswordHash(tx, user.id, passwordHash);
    await repo.consumeResetTokens(tx, user.id);
    await repo.revokeAllForUser(tx, user.id);
    await audit(tx, { action: "AUTH_PASSWORD_RESET", actorId: user.id, ip: ctx.ip });
    return true;
  });
  if (!ok) throw invalidToken();
}

/**
 * A signed-in user changes their own password. The current password is required; other
 * sessions are signed out and the one making the change stays.
 */
export async function changePassword(
  auth: Express.AuthUser,
  body: ChangePassword,
  ctx: ReqCtx,
): Promise<void> {
  await limitPasswordChange(auth.id);
  const user = await repo.findUserById(db, auth.id);
  if (!user || !user.isActive) throw unauthorized();

  if (user.passwordHash === null || !(await verifyPassword(user.passwordHash, body.currentPassword))) {
    await audit(db, { action: "AUTH_PASSWORD_CHANGE_FAILED", actorId: user.id, ip: ctx.ip });
    throw validationFailed([
      { path: "currentPassword", message: "Your current password is not correct" },
    ]);
  }
  if (await isBreachedPassword(body.newPassword)) {
    throw validationFailed([
      {
        path: "newPassword",
        message: "This password has appeared in a data breach. Choose a different one.",
      },
    ]);
  }
  const passwordHash = await hashPassword(body.newPassword);
  await withAuditTx({ id: user.id, ip: ctx.ip }, async (tx) => {
    await repo.setPasswordHash(tx, user.id, passwordHash);
    await repo.consumeResetTokens(tx, user.id);
    await repo.revokeOtherFamilies(tx, user.id, auth.sid);
    await audit(tx, { action: "AUTH_PASSWORD_CHANGED", actorId: user.id, ip: ctx.ip });
  });
}

// ---------- Current user & sessions -----------------------------------

export async function me(auth: Express.AuthUser): Promise<MeResponse> {
  const user = await repo.findUserById(db, auth.id);
  if (!user || !user.isActive) throw unauthorized();
  return {
    user: await toSessionUser(user, auth.viewAs ? false : auth.mfa),
    // Permissions follow the role in the verified token, which is what authorize() enforces.
    permissions: await permissionsOf(auth.role),
    dataScope: await dataScopeOf(auth.role),
    ...(auth.viewAs ? { viewAs: viewInfo(auth.viewAs) } : await impersonationRights(auth)),
  };
}

function viewInfo({ id, expiresAt, canWrite }: NonNullable<Express.AuthUser["viewAs"]>): NonNullable<MeResponse["viewAs"]> {
  return { id, expiresAt, canWrite };
}

/**
 * A super admin may act as anyone. Anyone else verified who manages users may view lower users'
 * portals only while their role sees all records (impersonations/service.ts).
 */
async function impersonationRights(auth: Express.AuthUser): Promise<Pick<MeResponse, "canImpersonate" | "superUser">> {
  if (!auth.mfa || !(await hasPermission(auth.role, "users:manage"))) return {};
  if (await isSuperRole(auth.role)) return { canImpersonate: true, superUser: true };
  return (await dataScopeOf(auth.role)) === "all" ? { canImpersonate: true } : {};
}

export async function listSessions(auth: Express.AuthUser): Promise<AuthSession[]> {
  const rows = await repo.listActiveSessions(db, auth.id);
  return rows.map((s) => ({
    id: s.id,
    userAgent: s.userAgent,
    ipAddress: s.ipAddress,
    createdAt: toIso(s.createdAt),
    expiresAt: toIso(s.expiresAt),
    current: s.familyId === auth.sid,
  }));
}

export async function revokeSession(
  auth: Express.AuthUser,
  sessionId: string,
  ctx: ReqCtx,
): Promise<void> {
  await withAuditTx({ id: auth.id, ip: ctx.ip }, async (tx) => {
    const session = await repo.findActiveSession(tx, sessionId, auth.id);
    if (!session) throw notFound("Session");
    await repo.revokeFamily(tx, session.familyId);
    await audit(tx, { action: "AUTH_SESSION_REVOKED", actorId: auth.id, ip: ctx.ip });
  });
}
