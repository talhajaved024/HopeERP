import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  DONOR_ACCESS_CODE_MAX_ATTEMPTS,
  DONOR_VERIFY_TTL_HOURS,
  PASSWORD_RESET_TTL_MINUTES as RESET_TTL_MINUTES,
  canonicalDonorCode,
  type DonorLogin,
  type DonorRegister,
  type DonorResetPassword,
  type DonorSession,
  type DonorSetup,
  type DonorSetupCheck,
  type DonorSetupCheckResult,
  type DonorVerify,
} from "@hope/shared";
import { getEnv } from "../../config/env";
import { db, type Executor } from "../../db/client";
import { audit, withAuditTx } from "../../db/tx";
import { enqueue, drainJobs } from "../../jobs/queue";
import { decryptField, encryptField, hashPassword, randomToken, sha256, verifyDummyPassword, verifyPassword } from "../../lib/crypto";
import { addDays, addMinutes, toIso } from "../../lib/dates";
import { isBreachedPassword } from "../../lib/hibp";
import { logger } from "../../lib/logger";
import { HttpProblem, unauthorized, validationFailed } from "../../lib/problem";
import { signDonorAccess } from "../../lib/tokens";
import { limitDonorRegistration, limitLogin, limitPasswordReset } from "../../middleware/rate-limit";
import { accessCodeLookup, canonicalEmail, emailLookup, isGmailAddress, mailboxLookup, normaliseEmail, phoneLookup } from "../donors/contacts";
import { notify } from "../notifications/events";
import type { EmailJob } from "../receipts/service";
import { recordSecurityEvent } from "../security/monitor";
import * as repo from "./repository";
import type { AccountRow, DonorMatch } from "./repository";

export interface ReqCtx {
  ip: string | null;
  ua: string | null;
}

/** What the controller turns into cookies. */
export interface IssuedDonorSession {
  access: string;
  refresh: string;
  donor: DonorSession;
}

/**
 * A donor stays signed in on a device for 30 days from signing in (owner's decision, 29 Nov 2026),
 * with no shorter "unused for a while" limit: donors visit rarely, and can only read their own
 * donations. Staff sessions are stricter (7 days, 12 hours unused): see auth/service.ts.
 * Signing out, a password reset, deactivation or a reused token still end a session at once.
 */
export const DONOR_REFRESH_TTL_DAYS = 30;
const REFRESH_IDLE_MINUTES = DONOR_REFRESH_TTL_DAYS * 24 * 60;
export const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MAX_MINUTES = 15;
const TABLE = "donor_accounts";

/** One message for every credential failure: unknown email or Donor ID, wrong password, locked, inactive. */
const invalidCredentials = () => unauthorized("Invalid email, Donor ID or password");
const invalidLink = () => validationFailed([{ path: "token", message: "This link is invalid or has expired" }]);
const breached = () =>
  validationFailed([{ path: "password", message: "This password has appeared in a data breach. Choose a different one." }]);
/** One answer for an unknown Donor ID and a wrong, used, cancelled or expired code. */
const invalidSetupCode = () =>
  validationFailed(
    [{ path: "code", message: "This Donor ID and setup code do not match, or the code has expired. Ask HOPE Club for a new code." }],
    "The setup code was not accepted",
  );

/** Only ever answered after the correct password, so it does not reveal which emails exist. */
const emailNotVerified = () =>
  new HttpProblem({
    status: 403,
    slug: "email-not-verified",
    title: "Confirm your email address",
    detail: "Open the link we emailed you to confirm your address, then sign in.",
  });

const accountClosed = () => unauthorized("This account is no longer available. Please contact HOPE Club.");

export function isLocked(account: Pick<AccountRow, "lockedUntil">, now: Date): boolean {
  return account.lockedUntil !== null && new Date(toIso(account.lockedUntil)) > now;
}

/** 5th failure → 1 min, then 2, 4, 8, capped at 15 min (the same rule as staff sign-in). */
export function lockoutMinutes(failedLogins: number): number {
  return Math.min(2 ** Math.min(failedLogins - LOCKOUT_THRESHOLD, 10), LOCKOUT_MAX_MINUTES);
}

/** An account may be used once its email is confirmed, or once it was set up with a staff code. */
const isProven = (account: AccountRow) => account.emailVerifiedAt !== null || account.activatedByCodeAt !== null;

const emailOf = (account: AccountRow): string | null => (account.emailEnc ? decryptField(account.emailEnc) : null);

const event = (action: string, accountId: string, ip: string | null, data?: Record<string, unknown>) => ({
  action,
  actorId: null,
  ip,
  tableName: TABLE,
  recordId: accountId,
  ...(data ? { data } : {}),
});

/** A named entry on the donor record's own history (shown in the audit log for that donor). */
const donorEvent = (action: string, donorId: string, ip: string | null, data?: Record<string, unknown>) => ({
  action,
  actorId: null,
  ip,
  tableName: "donors",
  recordId: donorId,
  ...(data ? { data } : {}),
});

// ---------- Work detached from the response ---------------------------

const background = new Set<Promise<void>>();

/**
 * Registration, "send it again" and "forgot password" answer the same way whether or not the
 * address has an account; the database and email work runs after the response, so timing does not
 * reveal which addresses are registered.
 */
function detach(what: string, work: () => Promise<void>): void {
  const task = work()
    .catch((err: unknown) => logger.error({ err }, `${what} failed`))
    .finally(() => background.delete(task));
  background.add(task);
}

/** Lets tests wait for the detached work. */
export async function flushDonorBackground(): Promise<void> {
  await Promise.all([...background]);
  await drainJobs();
}

function sendMail(to: string, subject: string, text: string): Promise<string> {
  // The payload holds a single-use link: dropped from the queue as soon as it has been sent.
  return enqueue<EmailJob>("email", { kind: "plain", to, subject, text }, { ownerId: null, discardOnComplete: true });
}

async function sendVerification(ex: Executor, account: AccountRow, email: string): Promise<void> {
  const token = randomToken();
  await repo.insertEmailToken(ex, account.id, "verify", sha256(token), addMinutes(new Date(), DONOR_VERIFY_TTL_HOURS * 60));
  const link = `${getEnv().portalUrl}/donor/verify?token=${encodeURIComponent(token)}`;
  const org = getEnv().org.name;
  await sendMail(
    email,
    `Confirm your email address — ${org}`,
    `Hello ${account.fullName},\n\n` +
      `Thank you for creating a donor account with ${org}. Confirm your email address with the link ` +
      `below. It works once and expires in ${DONOR_VERIFY_TTL_HOURS} hours.\n\n${link}\n\n` +
      `If you did not create this account, you can ignore this email: nothing will happen.`,
  );
}

// ---------- Registration ----------------------------------------------

/**
 * Creates an account that cannot be used until its email address is confirmed. Always resolves the
 * same way. An address that already has a confirmed account gets a note saying so instead; an
 * unconfirmed one is replaced, so nobody can hold an address they do not own.
 */
export async function register(body: DonorRegister, ctx: ReqCtx): Promise<void> {
  const email = normaliseEmail(body.email);
  // Counted per mailbox, so other spellings of one Gmail address share the limit.
  await limitDonorRegistration(ctx.ip, canonicalEmail(email));
  if (await isBreachedPassword(body.password)) throw breached();
  const passwordHash = await hashPassword(body.password);
  const emailHash = emailLookup(email);
  const mailboxHash = mailboxLookup(email);

  detach("donor registration", async () => {
    const existing = await repo.findByMailbox(db, mailboxHash);
    // A deactivated account stays closed: registering again neither reopens nor replaces it.
    if (existing && !existing.isActive) return;
    if (existing?.emailVerifiedAt) {
      const org = getEnv().org.name;
      const signInPage = `${getEnv().portalUrl}/login?as=donor`;
      // One account per mailbox, whichever way it was created: say how this one signs in.
      const how =
        existing.googleSub && !existing.passwordHash
          ? `You created it with Google: open ${signInPage} and choose "Continue with Google". ` +
            `To also sign in with a password, use "Forgot your password?" on that page to set one.`
          : `Sign in at ${signInPage}, or use "Forgot your password?" there.`;
      await sendMail(
        // To the address the account holds (the typed spelling may differ for the same mailbox).
        existing.emailEnc ? decryptField(existing.emailEnc) : email,
        `You already have a donor account — ${org}`,
        `Hello ${existing.fullName},\n\n` +
          `Someone tried to create a donor account with this email address, but you already have one. ${how}\n\n` +
          `If this was not you, you can ignore this email: your account is unchanged.`,
      );
      return;
    }
    const account = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
      const row = existing
        ? // Never confirmed: replaced whole (name, password and the spelling of the address).
          await repo.updateAccount(tx, existing.id, { fullName: body.fullName, passwordHash, emailEnc: encryptField(email), emailHash, unlock: true })
        : await repo.insertAccount(tx, {
            fullName: body.fullName,
            emailEnc: encryptField(email),
            emailHash,
            mailboxHash,
            passwordHash,
            googleSub: null,
            verified: false,
          });
      await repo.consumeEmailTokens(tx, row.id, "verify");
      await audit(tx, event("DONOR_REGISTERED", row.id, ctx.ip, { method: "password" }));
      return row;
    });
    await sendVerification(db, account, email);
  });
}

/** A new confirmation link, for an account that has not been confirmed yet. Always the same answer. */
export async function resendVerification(emailInput: string, ctx: ReqCtx): Promise<void> {
  await limitPasswordReset(ctx.ip);
  const mailboxHash = mailboxLookup(emailInput);
  detach("donor verification resend", async () => {
    const account = await repo.findByMailbox(db, mailboxHash);
    if (!account?.emailEnc || !account.isActive || account.emailVerifiedAt) return;
    await repo.consumeEmailTokens(db, account.id, "verify");
    // To the address the account was registered with, not the spelling typed just now.
    await sendVerification(db, account, decryptField(account.emailEnc));
  });
}

// ---------- Linking an account to a donor record ----------------------

/**
 * Called once the email address is proven (the emailed link, a password reset, or Google's
 * verified address). An active donor record with that address is linked at once. Otherwise the
 * account stays unlinked and the portal asks for the phone number (`addPhone`): since 16 Dec 2026
 * no donor record is created before the phone number is known (owner's rule).
 */
async function linkByEmail(tx: Executor, account: AccountRow, ctx: ReqCtx): Promise<AccountRow> {
  if (account.donorId || !account.emailHash) return account;
  const existing = await repo.findDonorByEmailHash(tx, account.emailHash);
  if (!existing) return account;
  if (await repo.accountExistsForDonor(tx, existing.id)) {
    // The donor record with this address already belongs to another account. That happens when
    // staff changed a donor's email after the donor had signed up: the record is never handed to
    // a second account. The account stays unlinked and is asked for its phone number.
    return account;
  }
  await audit(tx, event("DONOR_LINKED", account.id, ctx.ip, { donorId: existing.id, newDonorRecord: false, via: "email" }));
  await repo.cancelPendingRequests(tx, { accountId: account.id }, "Linked by email address");
  return repo.updateAccount(tx, account.id, { donorId: existing.id });
}

/**
 * Confirms the address and signs the donor in. The link alone is not enough: the password chosen
 * at registration is asked for again, so a link sent to someone who did not register (because a
 * stranger typed their address) cannot activate an account that stranger controls.
 */
export async function verifyEmail(body: DonorVerify, ctx: ReqCtx): Promise<IssuedDonorSession> {
  await limitPasswordReset(ctx.ip);
  const tokenHash = sha256(body.token);
  const pending = await db.transaction((tx) => repo.findUsableEmailTokenForUpdate(tx, tokenHash, "verify"));
  const candidate = pending ? await repo.findById(db, pending.accountId) : undefined;
  if (!candidate || !candidate.isActive || !candidate.passwordHash) {
    await verifyDummyPassword(body.password);
    throw invalidLink();
  }
  if (!(await verifyPassword(candidate.passwordHash, body.password))) {
    await audit(db, event("DONOR_LOGIN_FAILED", candidate.id, ctx.ip, { step: "confirm-email" }));
    throw validationFailed([{ path: "password", message: "That is not the password you chose when registering" }]);
  }

  const account = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    // Re-read under lock: the link may have been used by a parallel request.
    const row = await repo.findUsableEmailTokenForUpdate(tx, tokenHash, "verify");
    if (!row) return undefined;
    const verified = await repo.updateAccount(tx, row.accountId, { verified: true, unlock: true });
    await repo.consumeEmailTokens(tx, row.accountId, "verify");
    await audit(tx, event("DONOR_EMAIL_VERIFIED", row.accountId, ctx.ip));
    return verified;
  });
  if (!account) throw invalidLink();
  return startSession(account, ctx, "password");
}

/**
 * Whether an emailed link (confirm address, reset password) can still be used, and until when, so
 * the page can say "expired" the moment it opens instead of after the donor has typed a password.
 * Read-only: the link is not used up. Unknown, used, expired and inactive-account links all get
 * the same answer.
 */
export async function checkLink(token: string, purpose: repo.EmailTokenPurpose, ctx: ReqCtx): Promise<{ expiresAt: string }> {
  await limitPasswordReset(ctx.ip);
  const expiresAt = await repo.findUsableEmailTokenExpiry(db, sha256(token), purpose);
  if (!expiresAt) throw invalidLink();
  return { expiresAt: toIso(expiresAt) };
}

// ---------- Sessions --------------------------------------------------

/** What the portal shows: the record, and whether the phone step or a staff decision comes first. */
async function toDonorSession(ex: Executor, account: AccountRow): Promise<DonorSession> {
  const donor = account.donorId ? await repo.findLinkedDonor(ex, account.donorId) : undefined;
  if (account.donorId && !donor) throw accountClosed();
  const request = await repo.latestOpenOrRejectedRequest(ex, account.id);
  const pending = request?.status === "pending";
  const state: DonorSession["state"] = pending ? "pending_confirmation" : donor?.hasPhone ? "active" : "needs_phone";
  return {
    accountId: account.id,
    state,
    donorId: donor?.id ?? null,
    donorCode: donor?.donorCode ?? null,
    fullName: donor?.fullName ?? account.fullName,
    email: emailOf(account),
    hasPassword: account.passwordHash !== null,
    google: account.googleSub !== null,
    // A rejection matters to the donor only until they are linked one way or another.
    linkRequest:
      request && (pending || state === "needs_phone")
        ? {
            status: pending ? "pending" : "rejected",
            createdAt: toIso(request.createdAt),
            decidedAt: request.decidedAt ? toIso(request.decidedAt) : null,
            note: request.decisionNote,
          }
        : null,
  };
}

async function issueSession(ex: Executor, account: AccountRow, familyId: string, ctx: ReqCtx, expiresAt: Date): Promise<IssuedDonorSession> {
  const donor = await toDonorSession(ex, account);
  const refresh = randomToken();
  await repo.insertSession(ex, {
    accountId: account.id,
    familyId,
    tokenHash: sha256(refresh),
    expiresAt,
    userAgent: ctx.ua,
    ipAddress: ctx.ip,
  });
  return { access: await signDonorAccess({ sub: account.id, sid: familyId }), refresh, donor };
}

type SignInMethod = "password" | "google" | "setup_code";

function startSession(account: AccountRow, ctx: ReqCtx, method: SignInMethod): Promise<IssuedDonorSession> {
  return withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const linked = await linkByEmail(tx, account, ctx);
    await repo.markLoggedIn(tx, linked.id);
    await audit(tx, event("DONOR_LOGIN", linked.id, ctx.ip, { method }));
    return issueSession(tx, linked, randomUUID(), ctx, addDays(new Date(), DONOR_REFRESH_TTL_DAYS));
  });
}

/** Signs in with an email address or a Donor ID, and a password. */
export async function login(body: DonorLogin, ctx: ReqCtx): Promise<IssuedDonorSession> {
  const byEmail = body.identifier.includes("@");
  const identity = byEmail ? canonicalEmail(body.identifier) : (canonicalDonorCode(body.identifier) ?? body.identifier.trim().toUpperCase());
  await limitLogin(ctx.ip, `donor:${identity}`);

  const account = byEmail ? await repo.findByMailbox(db, mailboxLookup(identity)) : await repo.findByDonorCode(db, identity);
  if (!account || !account.isActive || !account.passwordHash || isLocked(account, new Date())) {
    // Same work and same response as a wrong password.
    await verifyDummyPassword(body.password);
    throw invalidCredentials();
  }
  if (!(await verifyPassword(account.passwordHash, body.password))) {
    await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
      const failed = await repo.incrementFailedLogins(tx, account.id);
      if (failed >= LOCKOUT_THRESHOLD) {
        await repo.setLockedUntil(tx, account.id, addMinutes(new Date(), lockoutMinutes(failed)));
        recordSecurityEvent({ kind: "account_locked", ip: ctx.ip, target: identity, userAgent: ctx.ua, detail: `${failed} failed donor sign-ins` });
      }
      await audit(tx, event("DONOR_LOGIN_FAILED", account.id, ctx.ip, { with: byEmail ? "email" : "donor_id" }));
    });
    throw invalidCredentials();
  }
  if (!isProven(account)) throw emailNotVerified();
  return startSession(account, ctx, "password");
}

export async function rotateRefresh(rawToken: string | undefined, ctx: ReqCtx): Promise<IssuedDonorSession> {
  if (!rawToken) throw unauthorized();
  const hash = sha256(rawToken);

  // Returned (not thrown) from the transaction, so revoking a reused family is committed first.
  const outcome = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const current = await repo.findSessionByHashForUpdate(tx, hash);
    if (!current) return { ok: false as const, reason: "Authentication is required" };

    if (current.revokedAt !== null) {
      await repo.revokeFamily(tx, current.familyId);
      await audit(tx, event("DONOR_REFRESH_REUSE", current.accountId, ctx.ip));
      recordSecurityEvent({ kind: "token_reuse", ip: ctx.ip, target: `donor account ${current.accountId}`, userAgent: ctx.ua, detail: "revoked donor refresh token presented again" });
      return { ok: false as const, reason: "Session revoked" };
    }

    const now = new Date();
    const expiresAt = new Date(toIso(current.expiresAt));
    const account = await repo.findById(tx, current.accountId);
    // A linked record that was removed ends the session; an account not linked yet may continue.
    const donorGone = account?.donorId ? !(await repo.findLinkedDonor(tx, account.donorId)) : false;
    if (
      expiresAt <= now ||
      addMinutes(new Date(toIso(current.createdAt)), REFRESH_IDLE_MINUTES) <= now ||
      !account ||
      !account.isActive ||
      !isProven(account) ||
      donorGone
    ) {
      await repo.revokeSessionById(tx, current.id);
      return { ok: false as const, reason: "Session expired" };
    }

    await repo.revokeSessionById(tx, current.id);
    // The family keeps the absolute expiry it got at sign-in; rotation never extends it.
    return { ok: true as const, session: await issueSession(tx, account, current.familyId, ctx, expiresAt) };
  });

  if (!outcome.ok) throw unauthorized(outcome.reason);
  return outcome.session;
}

/** Revokes the session family of the presented refresh token. Idempotent. */
export async function logout(rawToken: string | undefined, ctx: ReqCtx): Promise<void> {
  if (!rawToken) return;
  await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const session = await repo.findSessionByHashForUpdate(tx, sha256(rawToken));
    if (!session) return;
    await repo.revokeFamily(tx, session.familyId);
    await audit(tx, event("DONOR_LOGOUT", session.accountId, ctx.ip));
  });
}

export async function me(donor: Express.AuthDonor): Promise<DonorSession> {
  const account = await repo.findById(db, donor.accountId);
  if (!account || !account.isActive) throw unauthorized();
  return toDonorSession(db, account);
}

// ---------- The phone step (owner's rule, 16 Dec 2026) ----------------

const phoneProblem = (slug: string, title: string, detail: string) =>
  new HttpProblem({ status: 409, slug, title, detail, errors: [{ path: "phone", message: detail }] });

/**
 * The phone number decides which donor record the account belongs to:
 *  - no active record has it: a new donor record is made with it (staff are notified), or, for an
 *    account already linked to a record without a number, that record gets it;
 *  - a record has it whose email is the account's own confirmed address: linked at once;
 *  - a record has it otherwise: a link request waits for staff to confirm, because a typed number
 *    proves nothing and the record's history must not be shown to whoever typed it.
 * Refused (409, on `phone`): the record already has a portal account; staff rejected this account
 * for that record before; a request is already waiting; the account's record already has a number;
 * several records share the number from before the rule (`phone-shared`) and none has the
 * account's address.
 */
export async function addPhone(donor: Express.AuthDonor, phone: string, ctx: ReqCtx): Promise<DonorSession> {
  // Each try can reveal whether a number is on file: 5 per 15 minutes per account and address.
  await limitLogin(ctx.ip, `donor-phone:${donor.accountId}`);
  const phoneHash = phoneLookup(phone);

  return withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const account = await repo.findByIdForUpdate(tx, donor.accountId);
    if (!account || !account.isActive) throw unauthorized();
    if (await repo.findPendingRequest(tx, account.id)) {
      throw phoneProblem("link-request-pending", "Your request is waiting", "HOPE Club is still checking your earlier request. Cancel it to use another number.");
    }
    const own = account.donorId ? await repo.findLinkedDonor(tx, account.donorId) : undefined;
    if (account.donorId && !own) throw accountClosed();
    if (own?.hasPhone) {
      throw phoneProblem("phone-already-set", "Your record already has a phone number", "To change your phone number, please contact HOPE Club.");
    }

    const matches = await repo.findDonorsByPhoneHash(tx, phoneHash);
    if (matches.length === 0) {
      const sealed = { phoneEnc: encryptField(phone.trim()), phoneHash };
      if (own) {
        await repo.setDonorPhone(tx, own.id, sealed);
        await audit(tx, donorEvent("DONOR_PHONE_ADDED", own.id, ctx.ip, { donorAccountId: account.id }));
        return toDonorSession(tx, account);
      }
      const created = await repo.insertDonor(tx, { fullName: account.fullName, emailEnc: account.emailEnc, emailHash: account.emailHash, ...sealed });
      await notify(tx, {
        kind: "donor_registered",
        actorId: null,
        entity: { type: "donor", id: created.id },
        summary: { subject: created.fullName, code: created.donorCode },
      });
      await audit(tx, event("DONOR_LINKED", account.id, ctx.ip, { donorId: created.id, newDonorRecord: true, via: "phone" }));
      return toDonorSession(tx, await repo.updateAccount(tx, account.id, { donorId: created.id }));
    }
    // A number several records shared before the rule began: the one with the account's own
    // confirmed address, else staff sort it out (they can give a setup code).
    const sameEmail = matches.find((m) => sameHash(account.emailHash, m.emailHash));
    if (matches.length > 1 && !sameEmail) {
      throw phoneProblem(
        "phone-shared",
        "This number is on more than one donor record",
        "This phone number is on more than one donor record. Please contact HOPE Club to set up your account.",
      );
    }
    return requestLink(tx, account, sameEmail ?? (matches[0] as DonorMatch), ctx);
  });
}

const sameHash = (a: Buffer | null, b: Buffer | null) => a !== null && b !== null && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

async function requestLink(tx: Executor, account: AccountRow, match: DonorMatch, ctx: ReqCtx): Promise<DonorSession> {
  if (await repo.accountExistsForDonor(tx, match.id)) {
    throw phoneProblem(
      "record-has-account",
      "This number is on a donor record with a portal account",
      "This phone number belongs to a donor who already has a portal account. Sign in with that account, or contact HOPE Club.",
    );
  }
  // The account's confirmed email is on the record too: that proves it, as at sign-in.
  if (sameHash(account.emailHash, match.emailHash)) {
    await audit(tx, event("DONOR_LINKED", account.id, ctx.ip, { donorId: match.id, newDonorRecord: false, via: "phone+email" }));
    return toDonorSession(tx, await repo.updateAccount(tx, account.id, { donorId: match.id }));
  }
  if (await repo.wasRejected(tx, account.id, match.id)) {
    throw phoneProblem(
      "link-rejected",
      "HOPE Club could not confirm this record",
      "HOPE Club could not confirm that the record with this phone number is yours. Please contact HOPE Club.",
    );
  }
  const request = await repo.insertLinkRequest(tx, account.id, match.id, account.fullName);
  await notify(tx, {
    kind: "donor_link_request",
    actorId: null,
    entity: { type: "donor", id: match.id },
    summary: { subject: match.fullName, code: match.donorCode },
  });
  await audit(tx, event("DONOR_LINK_REQUESTED", account.id, ctx.ip, { donorId: match.id, requestId: request.id }));
  return toDonorSession(tx, account);
}

/** The donor withdraws a waiting request (for instance to type another number). */
export async function cancelLinkRequest(donor: Express.AuthDonor, ctx: ReqCtx): Promise<DonorSession> {
  return withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const account = await repo.findByIdForUpdate(tx, donor.accountId);
    if (!account || !account.isActive) throw unauthorized();
    const pending = await repo.findPendingRequest(tx, account.id);
    if (pending) {
      await repo.cancelPendingRequests(tx, { accountId: account.id }, "Cancelled by the donor");
      await audit(tx, event("DONOR_LINK_CANCELLED", account.id, ctx.ip, { donorId: pending.donorId, requestId: pending.id }));
    }
    return toDonorSession(tx, account);
  });
}

// ---------- Portal access given by staff: Donor ID + setup code -------

interface CheckedCode {
  donor: DonorMatch;
  codeId: string;
  expiresAt: string;
}

/**
 * Checks a Donor ID and setup code, with the code locked. A wrong code is counted (the fifth
 * cancels it) and committed before the refusal; every refusal looks the same.
 */
async function checkCode(body: DonorSetupCheck, ctx: ReqCtx): Promise<CheckedCode> {
  const typed = accessCodeLookup(body.code);
  const outcome = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const donor = await repo.findDonorByCode(tx, body.donorCode);
    const live = donor ? await repo.findLiveCodeForUpdate(tx, donor.id) : undefined;
    if (!donor || !live) return undefined;
    if (timingSafeEqual(Buffer.from(live.codeHash), typed)) return { donor, codeId: live.id, expiresAt: toIso(live.expiresAt) };
    const tries = await repo.recordWrongCode(tx, live.id, DONOR_ACCESS_CODE_MAX_ATTEMPTS);
    await audit(tx, donorEvent("DONOR_SETUP_FAILED", donor.id, ctx.ip, { tries, cancelled: tries >= DONOR_ACCESS_CODE_MAX_ATTEMPTS }));
    return undefined;
  });
  if (outcome) return outcome;
  recordSecurityEvent({ kind: "login_failed", ip: ctx.ip, target: body.donorCode, userAgent: ctx.ua, detail: "wrong donor setup code" });
  throw invalidSetupCode();
}

async function limitSetup(body: DonorSetupCheck, ctx: ReqCtx): Promise<void> {
  await limitPasswordReset(ctx.ip);
  await limitLogin(ctx.ip, `donor-setup:${body.donorCode}`);
}

/** Step 1 of `/donor/setup`: are the Donor ID and code right? Does not use the code up. */
export async function checkSetup(body: DonorSetupCheck, ctx: ReqCtx): Promise<DonorSetupCheckResult> {
  await limitSetup(body, ctx);
  const checked = await checkCode(body, ctx);
  return { fullName: checked.donor.fullName, expiresAt: checked.expiresAt };
}

/**
 * Step 2: chooses the password and signs in. Creates the donor's account (no email: it signs in with
 * the Donor ID), or sets a new password on the account the record already has. The code is used
 * up; requests from other accounts waiting for this record are closed.
 */
export async function completeSetup(body: DonorSetup, ctx: ReqCtx): Promise<IssuedDonorSession> {
  await limitSetup(body, ctx);
  if (await isBreachedPassword(body.password)) throw breached();
  const passwordHash = await hashPassword(body.password);

  const { donor, codeId } = await checkCode(body, ctx);

  const account = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    // Locked again: a parallel request may have used the code since it was checked.
    const live = await repo.findLiveCodeForUpdate(tx, donor.id);
    if (live?.id !== codeId) throw invalidSetupCode();
    const existing = await repo.findByDonorId(tx, donor.id);
    if (existing && !existing.isActive) throw invalidSetupCode();
    const row = existing
      ? await repo.updateAccount(tx, existing.id, { passwordHash, unlock: true, activatedByCode: true })
      : await repo.insertAccount(tx, {
          fullName: donor.fullName,
          emailEnc: null,
          emailHash: null,
          mailboxHash: null,
          passwordHash,
          googleSub: null,
          verified: false,
          setUpWithCodeFor: donor.id,
        });
    if (existing) await repo.revokeAllForAccount(tx, existing.id);
    await repo.markCodeUsed(tx, codeId);
    await repo.cancelPendingRequests(tx, { donorId: donor.id }, "The record was given its own portal account");
    await audit(tx, donorEvent("DONOR_SETUP_COMPLETED", donor.id, ctx.ip, { donorAccountId: row.id, newAccount: !existing }));
    return row;
  });
  return startSession(account, ctx, "setup_code");
}

// ---------- Password reset --------------------------------------------

export async function forgotPassword(emailInput: string, ctx: ReqCtx): Promise<void> {
  await limitPasswordReset(ctx.ip);
  const mailboxHash = mailboxLookup(emailInput);
  detach("donor password reset request", async () => {
    const account = await repo.findByMailbox(db, mailboxHash);
    if (!account?.emailEnc || !account.isActive) return;
    const email = decryptField(account.emailEnc);
    if (!account.emailVerifiedAt) {
      // Never confirmed, so its name and password are whatever the person who typed this address
      // chose: a reset must not turn that into a confirmed account. Registering again replaces it.
      await sendMail(
        email,
        `Finish creating your donor account — ${getEnv().org.name}`,
        `Hello,\n\n` +
          `Someone asked to reset the password of a donor account with this email address, but the address was never confirmed, ` +
          `so there is no account to sign in to yet. Create it at ${getEnv().portalUrl}/donor/register and follow the link we then email you.\n\n` +
          `If you did not ask for this, you can ignore this email.`,
      );
      return;
    }
    const token = randomToken();
    await repo.consumeEmailTokens(db, account.id, "reset");
    await repo.insertEmailToken(db, account.id, "reset", sha256(token), addMinutes(new Date(), RESET_TTL_MINUTES));
    await audit(db, event("DONOR_PASSWORD_RESET_REQUESTED", account.id, ctx.ip));
    const link = `${getEnv().portalUrl}/donor/reset-password?token=${encodeURIComponent(token)}`;
    await sendMail(
      email,
      `Reset your donor account password — ${getEnv().org.name}`,
      `Hello ${account.fullName},\n\n` +
        `Use the link below to choose a new password. It works once and expires in ${RESET_TTL_MINUTES} minutes.\n\n${link}\n\n` +
        `If you did not ask for this, you can ignore this email.`,
    );
  });
}

/**
 * Sets a new password from an emailed link and signs the donor out everywhere. Reset links are
 * only issued for confirmed accounts (see forgotPassword), and only work for them. An account
 * created with Google gets its first password this way: one account, two ways to sign in.
 */
export async function resetPassword(body: DonorResetPassword, ctx: ReqCtx): Promise<void> {
  await limitPasswordReset(ctx.ip);
  if (await isBreachedPassword(body.password)) throw breached();
  const passwordHash = await hashPassword(body.password);

  const ok = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const row = await repo.findUsableEmailTokenForUpdate(tx, sha256(body.token), "reset");
    if (!row) return false;
    const account = await repo.findById(tx, row.accountId);
    if (!account || !account.isActive || !account.emailVerifiedAt) return false;
    const updated = await repo.updateAccount(tx, account.id, { passwordHash, unlock: true });
    await repo.consumeEmailTokens(tx, account.id, "reset");
    await repo.consumeEmailTokens(tx, account.id, "verify");
    await repo.revokeAllForAccount(tx, account.id);
    await audit(tx, event("DONOR_PASSWORD_RESET", account.id, ctx.ip));
    await linkByEmail(tx, updated, ctx);
    return true;
  });
  if (!ok) throw invalidLink();
}

// ---------- Google sign-in --------------------------------------------

export interface GoogleProfile {
  /** Google's stable account id. */
  sub: string;
  /** Verified by Google (the caller has checked `email_verified`). */
  email: string;
  name: string | null;
  /** Google's `hd` claim: set when the account belongs to a Google Workspace organisation. */
  hostedDomain: string | null;
}

/** The slug the sign-in page turns into "use your email and a password instead". */
export const GOOGLE_ADDRESS_UNCONFIRMED = "google-address-unconfirmed";

const googleAddressUnconfirmed = () =>
  new HttpProblem({
    status: 403,
    slug: GOOGLE_ADDRESS_UNCONFIRMED,
    title: "Google cannot confirm this email address",
    detail: "Create a donor account with this email address and a password instead.",
  });

/**
 * Whether Google's word proves who owns the address today. Google runs the mailbox for Gmail
 * addresses and for Workspace accounts (`hd`). Any other address (a Google account opened with,
 * say, a company or Yahoo address) was checked once, when that Google account was made:
 * `email_verified` stays true after the address has passed to someone else. Such an identity
 * must not open the account, or the donor record, that goes with the address.
 */
function googleOwnsAddress(profile: GoogleProfile): boolean {
  return isGmailAddress(profile.email) || (profile.hostedDomain ?? "").trim().length > 0;
}

/**
 * Signs in (or registers) with a Google identity. One account per mailbox: an existing account
 * for the address is connected to the Google identity, never duplicated.
 *  - Known Google id: that account, whatever address Google reports now.
 *  - Google does not run the mailbox: refused (see googleOwnsAddress).
 *  - Account never confirmed: its password and name came from whoever typed the address, who may
 *    not be its owner. Both are replaced and its emailed links stop working.
 *  - Account tied to a different Google id: the address has a new holder at Google. The identity
 *    is replaced, and the old password and every session end with it.
 *  - Deactivated account: left exactly as it is, and refused.
 * A new account is linked by email if a record has the address; otherwise the portal asks for the
 * phone number next.
 */
export async function googleSignIn(profile: GoogleProfile, ctx: ReqCtx): Promise<IssuedDonorSession> {
  const email = normaliseEmail(profile.email);
  const emailHash = emailLookup(email);
  const mailboxHash = mailboxLookup(email);
  const googleName = (profile.name ?? "").trim().slice(0, 160);

  if (!googleOwnsAddress(profile) && !(await repo.findByGoogleSub(db, profile.sub))) {
    // Outside a transaction, so the refusal stays on record.
    await audit(db, { action: "DONOR_GOOGLE_REFUSED", actorId: null, ip: ctx.ip, tableName: TABLE, data: { reason: "address not run by Google" } });
    throw googleAddressUnconfirmed();
  }

  const account = await withAuditTx({ id: null, ip: ctx.ip }, async (tx) => {
    const known = await repo.findByGoogleSub(tx, profile.sub);
    if (known) return known;
    if (!googleOwnsAddress(profile)) throw googleAddressUnconfirmed();

    const existing = await repo.findByMailbox(tx, mailboxHash);
    if (existing && !existing.isActive) return existing;
    if (existing?.googleSub) {
      await repo.revokeAllForAccount(tx, existing.id);
      await repo.consumeEmailTokens(tx, existing.id, "reset");
      await audit(tx, event("DONOR_GOOGLE_REPLACED", existing.id, ctx.ip));
      return repo.updateAccount(tx, existing.id, { googleSub: profile.sub, passwordHash: null, unlock: true });
    }
    if (existing?.emailVerifiedAt) {
      // Confirmed by its owner: Google becomes a second way into the same account.
      return repo.updateAccount(tx, existing.id, { googleSub: profile.sub });
    }
    if (existing) {
      await repo.consumeEmailTokens(tx, existing.id, "verify");
      await repo.consumeEmailTokens(tx, existing.id, "reset");
      return repo.updateAccount(tx, existing.id, {
        googleSub: profile.sub,
        passwordHash: null,
        verified: true,
        unlock: true,
        ...(googleName.length >= 2 ? { fullName: googleName } : {}),
      });
    }
    const created = await repo.insertAccount(tx, {
      fullName: googleName.length >= 2 ? googleName : (email.split("@")[0] ?? "Donor").padEnd(2, "."),
      emailEnc: encryptField(email),
      emailHash,
      mailboxHash,
      passwordHash: null,
      googleSub: profile.sub,
      verified: true,
    });
    await audit(tx, event("DONOR_REGISTERED", created.id, ctx.ip, { method: "google" }));
    return created;
  });
  if (!account.isActive) throw accountClosed();
  return startSession(account, ctx, "google");
}
