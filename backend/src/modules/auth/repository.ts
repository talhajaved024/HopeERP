import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../db/client";
import {
  mfaRecoveryCodes,
  passwordResetTokens,
  refreshSessions,
  users,
} from "../../db/tables";
import { forgetLiveSessions } from "./live-session";

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof refreshSessions.$inferSelect;

// ---------- Users ----------------------------------------------------

export async function findUserByEmail(ex: Executor, email: string): Promise<UserRow | undefined> {
  const [row] = await ex.select().from(users).where(eq(users.email, email)).limit(1);
  return row;
}

export async function findUserById(ex: Executor, id: string): Promise<UserRow | undefined> {
  const [row] = await ex.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}

/** Increments atomically; returns the new counter so the caller can decide on a lockout. */
export async function incrementFailedLogins(ex: Executor, id: string): Promise<number> {
  const [row] = await ex
    .update(users)
    .set({ failedLogins: sql`LEAST(${users.failedLogins} + 1, 1000)` })
    .where(eq(users.id, id))
    .returning({ failedLogins: users.failedLogins });
  return row?.failedLogins ?? 0;
}

export async function setLockedUntil(ex: Executor, id: string, until: Date): Promise<void> {
  await ex.update(users).set({ lockedUntil: until.toISOString() }).where(eq(users.id, id));
}

export async function clearLoginFailures(ex: Executor, id: string): Promise<void> {
  await ex.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, id));
}

export async function markLoggedIn(ex: Executor, id: string): Promise<void> {
  await ex
    .update(users)
    .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: sql`now()` })
    .where(eq(users.id, id));
}

export async function setTotpSecret(ex: Executor, id: string, secretEnc: Buffer): Promise<void> {
  await ex.update(users).set({ totpSecretEnc: secretEnc }).where(eq(users.id, id));
}

export async function setPasswordHash(ex: Executor, id: string, hash: string): Promise<void> {
  await ex
    .update(users)
    .set({ passwordHash: hash, failedLogins: 0, lockedUntil: null })
    .where(eq(users.id, id));
}

// ---------- Refresh sessions -----------------------------------------

export interface NewSession {
  userId: string;
  familyId: string;
  tokenHash: Buffer;
  expiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

export async function insertSession(ex: Executor, session: NewSession): Promise<void> {
  await ex.insert(refreshSessions).values({
    userId: session.userId,
    familyId: session.familyId,
    tokenHash: session.tokenHash,
    expiresAt: session.expiresAt.toISOString(),
    userAgent: session.userAgent,
    ipAddress: session.ipAddress,
  });
}

export async function findSessionByHashForUpdate(
  ex: Executor,
  tokenHash: Buffer,
): Promise<SessionRow | undefined> {
  const [row] = await ex
    .select()
    .from(refreshSessions)
    .where(eq(refreshSessions.tokenHash, tokenHash))
    .for("update");
  return row;
}

export async function revokeSessionById(ex: Executor, id: string): Promise<void> {
  const rows = await ex
    .update(refreshSessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(refreshSessions.id, id), isNull(refreshSessions.revokedAt)))
    .returning({ familyId: refreshSessions.familyId });
  for (const row of rows) forgetLiveSessions({ familyId: row.familyId });
}

export async function revokeFamily(ex: Executor, familyId: string): Promise<void> {
  await ex
    .update(refreshSessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(refreshSessions.familyId, familyId), isNull(refreshSessions.revokedAt)));
  forgetLiveSessions({ familyId });
}

export async function revokeAllForUser(ex: Executor, userId: string): Promise<void> {
  await ex
    .update(refreshSessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(refreshSessions.userId, userId), isNull(refreshSessions.revokedAt)));
  forgetLiveSessions({ userId });
}

/** Signs the user out everywhere except the session (family) they are using right now. */
export async function revokeOtherFamilies(
  ex: Executor,
  userId: string,
  keepFamilyId: string,
): Promise<void> {
  await ex
    .update(refreshSessions)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(refreshSessions.userId, userId),
        isNull(refreshSessions.revokedAt),
        sql`${refreshSessions.familyId} <> ${keepFamilyId}::uuid`,
      ),
    );
  forgetLiveSessions({ userId });
}

export async function listActiveSessions(ex: Executor, userId: string): Promise<SessionRow[]> {
  return ex
    .select()
    .from(refreshSessions)
    .where(
      and(
        eq(refreshSessions.userId, userId),
        isNull(refreshSessions.revokedAt),
        gt(refreshSessions.expiresAt, sql`now()`),
      ),
    )
    .orderBy(desc(refreshSessions.createdAt));
}

export async function findActiveSession(
  ex: Executor,
  id: string,
  userId: string,
): Promise<SessionRow | undefined> {
  const [row] = await ex
    .select()
    .from(refreshSessions)
    .where(
      and(
        eq(refreshSessions.id, id),
        eq(refreshSessions.userId, userId),
        isNull(refreshSessions.revokedAt),
      ),
    )
    .limit(1);
  return row;
}

// ---------- MFA recovery codes ---------------------------------------

export async function replaceRecoveryCodes(
  ex: Executor,
  userId: string,
  hashes: string[],
): Promise<void> {
  await ex.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
  await ex.insert(mfaRecoveryCodes).values(hashes.map((codeHash) => ({ userId, codeHash })));
}

export async function listUnusedRecoveryCodes(
  ex: Executor,
  userId: string,
): Promise<{ id: string; codeHash: string }[]> {
  return ex
    .select({ id: mfaRecoveryCodes.id, codeHash: mfaRecoveryCodes.codeHash })
    .from(mfaRecoveryCodes)
    .where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)));
}

/** Returns false if the code was consumed concurrently. */
export async function markRecoveryCodeUsed(ex: Executor, id: string): Promise<boolean> {
  const rows = await ex
    .update(mfaRecoveryCodes)
    .set({ usedAt: sql`now()` })
    .where(and(eq(mfaRecoveryCodes.id, id), isNull(mfaRecoveryCodes.usedAt)))
    .returning({ id: mfaRecoveryCodes.id });
  return rows.length === 1;
}

// ---------- Two-step replay guard (migration 0027) --------------------

/** The time step of the last authenticator code accepted for the user, if any. */
export async function lastTotpStep(ex: Executor, userId: string): Promise<number | null> {
  const result = await ex.execute<{ step: string | null }>(
    sql`SELECT totp_last_step::text AS step FROM app.mfa_guard WHERE user_id = ${userId}::uuid`,
  );
  const step = result.rows[0]?.step;
  return step === null || step === undefined ? null : Number(step);
}

/** Thrown inside claimMfa's transaction to undo a half-made claim. */
class ClaimRefused extends Error {}

/**
 * Records a completed two-step sign-in, all or nothing, so that two requests racing with the same
 * code or ticket cannot both succeed (rows are locked by the inserts). Refused (false) when:
 *  - the ticket already completed a sign-in (its `jti` is recorded: tickets are single-use), or
 *  - `step` is given and is not later than the last accepted code's step (the code was used).
 */
export async function claimMfa(
  ex: Executor,
  userId: string,
  ticketId: string,
  step: number | null,
): Promise<boolean> {
  try {
    return await ex.transaction(async (tx) => {
      // Tickets live 5 minutes; older records can go.
      await tx.execute(sql`DELETE FROM app.mfa_used_tickets WHERE used_at < now() - interval '10 minutes'`);
      const ticket = await tx.execute(sql`
        INSERT INTO app.mfa_used_tickets (jti, user_id) VALUES (${ticketId}::uuid, ${userId}::uuid)
        ON CONFLICT (jti) DO NOTHING
        RETURNING jti`);
      if (ticket.rows.length === 0) return false;
      const guard = await tx.execute(sql`
        INSERT INTO app.mfa_guard AS g (user_id, totp_last_step, completed_at)
        VALUES (${userId}::uuid, ${step}::bigint, now())
        ON CONFLICT (user_id) DO UPDATE
          SET totp_last_step = COALESCE(EXCLUDED.totp_last_step, g.totp_last_step), completed_at = now()
          WHERE EXCLUDED.totp_last_step IS NULL OR g.totp_last_step IS NULL OR g.totp_last_step < EXCLUDED.totp_last_step
        RETURNING user_id`);
      // A used code: undo the ticket record too, so the user can retry with the next code.
      if (guard.rows.length === 0) throw new ClaimRefused();
      return true;
    });
  } catch (err) {
    if (err instanceof ClaimRefused) return false;
    throw err;
  }
}

// ---------- Password reset tokens ------------------------------------

/** 'reset': forgot password or sent by an administrator. 'invite': a new staff member's first password. */
export type TokenPurpose = "reset" | "invite";

export async function insertResetToken(
  ex: Executor,
  userId: string,
  tokenHash: Buffer,
  expiresAt: Date,
  purpose: TokenPurpose = "reset",
): Promise<void> {
  await ex
    .insert(passwordResetTokens)
    .values({ userId, tokenHash, expiresAt: expiresAt.toISOString(), purpose });
}

/** A token of this purpose, locked; a token of the other purpose is not found. */
export async function findResetTokenForUpdate(ex: Executor, tokenHash: Buffer, purpose: TokenPurpose = "reset") {
  const [row] = await ex
    .select()
    .from(passwordResetTokens)
    .where(and(eq(passwordResetTokens.tokenHash, tokenHash), eq(passwordResetTokens.purpose, purpose)))
    .for("update");
  return row;
}

/** A token that can still be used: this purpose, unused, not expired, for an active account. */
export async function findUsableResetToken(ex: Executor, tokenHash: Buffer, purpose: TokenPurpose = "reset") {
  const [row] = await ex
    .select({
      expiresAt: passwordResetTokens.expiresAt,
      userId: users.id,
      email: users.email,
      fullName: users.fullName,
      role: users.role,
      hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
    })
    .from(passwordResetTokens)
    .innerJoin(users, eq(users.id, passwordResetTokens.userId))
    .where(
      and(
        eq(passwordResetTokens.tokenHash, tokenHash),
        eq(passwordResetTokens.purpose, purpose),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, sql`now()`),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  return row;
}

/** The latest invitation sent to each of these users (used or not), by user id. */
export async function latestInvites(
  ex: Executor,
  userIds: string[],
): Promise<Map<string, { sentAt: string; expiresAt: string }>> {
  if (userIds.length === 0) return new Map();
  const rows = await ex
    .selectDistinctOn([passwordResetTokens.userId], {
      userId: passwordResetTokens.userId,
      sentAt: passwordResetTokens.createdAt,
      expiresAt: passwordResetTokens.expiresAt,
    })
    .from(passwordResetTokens)
    .where(and(inArray(passwordResetTokens.userId, userIds), eq(passwordResetTokens.purpose, "invite")))
    .orderBy(passwordResetTokens.userId, desc(passwordResetTokens.createdAt));
  return new Map(rows.map((r) => [r.userId, { sentAt: r.sentAt, expiresAt: r.expiresAt }]));
}

/** Marks every outstanding token of the user as used (the one presented, and any siblings). */
export async function consumeResetTokens(ex: Executor, userId: string): Promise<void> {
  await ex
    .update(passwordResetTokens)
    .set({ usedAt: sql`now()` })
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
}
