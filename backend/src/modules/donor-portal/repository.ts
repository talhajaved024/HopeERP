import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Executor } from "../../db/client";
import { donorAccessCodes, donorAccounts, donorEmailTokens, donorLinkRequests, donorSessions, donors } from "../../db/tables";

export type AccountRow = typeof donorAccounts.$inferSelect;
export type DonorSessionRow = typeof donorSessions.$inferSelect;
export type EmailTokenPurpose = "verify" | "reset";

// ---------- Accounts --------------------------------------------------

/**
 * The account of a mailbox (migration 0038). Accounts are looked up by mailbox, never by the
 * address as typed: "a.b@gmail.com" and "ab@gmail.com" are one inbox and so one account.
 */
export async function findByMailbox(ex: Executor, mailboxHash: Buffer): Promise<AccountRow | undefined> {
  const [row] = await ex.select().from(donorAccounts).where(eq(donorAccounts.mailboxHash, mailboxHash)).limit(1);
  return row;
}

export async function findById(ex: Executor, id: string): Promise<AccountRow | undefined> {
  const [row] = await ex.select().from(donorAccounts).where(eq(donorAccounts.id, id)).limit(1);
  return row;
}

export async function findByGoogleSub(ex: Executor, googleSub: string): Promise<AccountRow | undefined> {
  const [row] = await ex.select().from(donorAccounts).where(eq(donorAccounts.googleSub, googleSub)).limit(1);
  return row;
}

export interface NewAccount {
  fullName: string;
  /** Null only for an account set up from a staff code, which is then linked from the start. */
  emailEnc: Buffer | null;
  emailHash: Buffer | null;
  mailboxHash: Buffer | null;
  passwordHash: string | null;
  googleSub: string | null;
  verified: boolean;
  /** Set up from a staff code: linked to this donor record at once. */
  setUpWithCodeFor?: string;
}

export async function insertAccount(ex: Executor, account: NewAccount): Promise<AccountRow> {
  const [row] = await ex
    .insert(donorAccounts)
    .values({
      fullName: account.fullName,
      emailEnc: account.emailEnc,
      emailHash: account.emailHash,
      mailboxHash: account.mailboxHash,
      passwordHash: account.passwordHash,
      googleSub: account.googleSub,
      emailVerifiedAt: account.verified ? sql`now()` : null,
      ...(account.setUpWithCodeFor ? { donorId: account.setUpWithCodeFor, activatedByCodeAt: sql`now()` } : {}),
    })
    .returning();
  if (!row) throw new Error("Donor account insert returned no row");
  return row;
}

export async function updateAccount(
  ex: Executor,
  id: string,
  // emailEnc and emailHash change together, and only to another spelling of the same mailbox.
  patch: Partial<Pick<AccountRow, "fullName" | "passwordHash" | "googleSub" | "donorId" | "emailEnc" | "emailHash">> & {
    verified?: true;
    unlock?: true;
    /** A staff code proved the account belongs to its donor record. */
    activatedByCode?: true;
  },
): Promise<AccountRow> {
  const { verified, unlock, activatedByCode, ...columns } = patch;
  const [row] = await ex
    .update(donorAccounts)
    .set({
      ...columns,
      // Keeps the first moment the address was confirmed.
      ...(verified ? { emailVerifiedAt: sql`COALESCE(${donorAccounts.emailVerifiedAt}, now())` } : {}),
      ...(unlock ? { failedLogins: 0, lockedUntil: null } : {}),
      ...(activatedByCode ? { activatedByCodeAt: sql`COALESCE(${donorAccounts.activatedByCodeAt}, now())` } : {}),
    })
    .where(eq(donorAccounts.id, id))
    .returning();
  if (!row) throw new Error("Donor account not found");
  return row;
}

/** Locks the account for the transaction (phone step, setup, confirming a link). */
export async function findByIdForUpdate(ex: Executor, id: string): Promise<AccountRow | undefined> {
  const [row] = await ex.select().from(donorAccounts).where(eq(donorAccounts.id, id)).for("update");
  return row;
}

/** The account linked to a donor record, if there is one. */
export async function findByDonorId(ex: Executor, donorId: string): Promise<AccountRow | undefined> {
  const [row] = await ex.select().from(donorAccounts).where(eq(donorAccounts.donorId, donorId)).limit(1);
  return row;
}

/** The account that signs in with this Donor ID: the one linked to that active donor record. */
export async function findByDonorCode(ex: Executor, donorCode: string): Promise<AccountRow | undefined> {
  const [row] = await ex
    .select({ account: donorAccounts })
    .from(donorAccounts)
    .innerJoin(donors, and(eq(donors.id, donorAccounts.donorId), isNull(donors.deletedAt)))
    .where(eq(donors.donorCode, donorCode))
    .limit(1);
  return row?.account;
}

/** Increments atomically; returns the new counter so the caller can decide on a lockout. */
export async function incrementFailedLogins(ex: Executor, id: string): Promise<number> {
  const [row] = await ex
    .update(donorAccounts)
    .set({ failedLogins: sql`LEAST(${donorAccounts.failedLogins} + 1, 1000)` })
    .where(eq(donorAccounts.id, id))
    .returning({ failedLogins: donorAccounts.failedLogins });
  return row?.failedLogins ?? 0;
}

export async function setLockedUntil(ex: Executor, id: string, until: Date): Promise<void> {
  await ex.update(donorAccounts).set({ lockedUntil: until.toISOString() }).where(eq(donorAccounts.id, id));
}

export async function markLoggedIn(ex: Executor, id: string): Promise<void> {
  await ex
    .update(donorAccounts)
    .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: sql`now()` })
    .where(eq(donorAccounts.id, id));
}

const donorMatchColumns = {
  id: donors.id,
  donorCode: donors.donorCode,
  fullName: donors.fullName,
  emailHash: donors.emailHash,
  hasPhone: sql<boolean>`${donors.phoneHash} IS NOT NULL`,
};
export type DonorMatch = { id: string; donorCode: string; fullName: string; emailHash: Buffer | null; hasPhone: boolean };

/**
 * The active donor records with this phone number: one at most since 16 Dec 2026
 * (donors_phone_hash_uq), more only for donors that already shared it then (migration 0048).
 */
export async function findDonorsByPhoneHash(ex: Executor, phoneHash: Buffer): Promise<DonorMatch[]> {
  return ex
    .select(donorMatchColumns)
    .from(donors)
    .where(and(eq(donors.phoneHash, phoneHash), isNull(donors.deletedAt)))
    .orderBy(donors.donorCode)
    .limit(10);
}

/** An active donor record by its Donor ID (`DN-000123`). */
export async function findDonorByCode(ex: Executor, donorCode: string): Promise<DonorMatch | undefined> {
  const [row] = await ex
    .select(donorMatchColumns)
    .from(donors)
    .where(and(eq(donors.donorCode, donorCode), isNull(donors.deletedAt)))
    .limit(1);
  return row;
}

/** Gives a donor record its first phone number (the donor typed it in the portal). */
export async function setDonorPhone(ex: Executor, donorId: string, phone: { phoneEnc: Buffer; phoneHash: Buffer }): Promise<void> {
  await ex
    .update(donors)
    .set(phone)
    .where(and(eq(donors.id, donorId), isNull(donors.phoneHash)));
}

/** The active (not removed) donor record with this email address, if there is one. */
export async function findDonorByEmailHash(ex: Executor, emailHash: Buffer) {
  const [row] = await ex
    .select({ id: donors.id, donorCode: donors.donorCode, fullName: donors.fullName })
    .from(donors)
    .where(and(eq(donors.emailHash, emailHash), isNull(donors.deletedAt)))
    .limit(1);
  return row;
}

/** A donor record made for an account that signed up online and matched no record (no owner: created_by NULL). */
export async function insertDonor(
  ex: Executor,
  input: { fullName: string; emailEnc: Buffer | null; emailHash: Buffer | null; phoneEnc: Buffer; phoneHash: Buffer },
) {
  const [row] = await ex
    .insert(donors)
    .values({
      donorCode: sql`app.next_donor_code()`,
      fullName: input.fullName,
      emailEnc: input.emailEnc,
      emailHash: input.emailHash,
      phoneEnc: input.phoneEnc,
      phoneHash: input.phoneHash,
      notes: "Registered online through the donor portal.",
    })
    .returning({ id: donors.id, donorCode: donors.donorCode, fullName: donors.fullName });
  if (!row) throw new Error("Donor insert returned no row");
  return row;
}

/** The donor record of a linked account, while that record has not been removed. */
export async function findLinkedDonor(ex: Executor, donorId: string) {
  const [row] = await ex
    .select({
      id: donors.id,
      donorCode: donors.donorCode,
      fullName: donors.fullName,
      hasPhone: sql<boolean>`${donors.phoneHash} IS NOT NULL`,
    })
    .from(donors)
    .where(and(eq(donors.id, donorId), isNull(donors.deletedAt)))
    .limit(1);
  return row;
}

export async function accountExistsForDonor(ex: Executor, donorId: string): Promise<boolean> {
  const [row] = await ex.select({ id: donorAccounts.id }).from(donorAccounts).where(eq(donorAccounts.donorId, donorId)).limit(1);
  return row !== undefined;
}

// ---------- Sessions --------------------------------------------------

export interface NewDonorSession {
  accountId: string;
  familyId: string;
  tokenHash: Buffer;
  expiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

export async function insertSession(ex: Executor, session: NewDonorSession): Promise<void> {
  await ex.insert(donorSessions).values({
    accountId: session.accountId,
    familyId: session.familyId,
    tokenHash: session.tokenHash,
    expiresAt: session.expiresAt.toISOString(),
    userAgent: session.userAgent,
    ipAddress: session.ipAddress,
  });
}

export async function findSessionByHashForUpdate(ex: Executor, tokenHash: Buffer): Promise<DonorSessionRow | undefined> {
  const [row] = await ex.select().from(donorSessions).where(eq(donorSessions.tokenHash, tokenHash)).for("update");
  return row;
}

export async function revokeSessionById(ex: Executor, id: string): Promise<void> {
  await ex
    .update(donorSessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(donorSessions.id, id), isNull(donorSessions.revokedAt)));
}

export async function revokeFamily(ex: Executor, familyId: string): Promise<void> {
  await ex
    .update(donorSessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(donorSessions.familyId, familyId), isNull(donorSessions.revokedAt)));
}

export async function revokeAllForAccount(ex: Executor, accountId: string): Promise<void> {
  await ex
    .update(donorSessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(donorSessions.accountId, accountId), isNull(donorSessions.revokedAt)));
}

/**
 * Whether a session is live, and which donor record it may read: the session family is not
 * revoked, the account is active and proven (email confirmed, or set up with a staff code), and a
 * linked donor record has not been removed. `donorId` is null for an account not linked yet (it
 * may only use the phone step). Checked on every donor request, so signing out, deactivating the
 * account or removing the donor takes effect at once.
 */
export async function liveAccount(ex: Executor, familyId: string, accountId: string): Promise<{ donorId: string | null } | null> {
  const result = await ex.execute<{ donor_id: string | null }>(sql`
    SELECT a.donor_id FROM app.donor_accounts a
    LEFT JOIN app.donors d ON d.id = a.donor_id
    WHERE a.id = ${accountId}::uuid AND a.is_active
      AND (a.email_verified_at IS NOT NULL OR a.activated_by_code_at IS NOT NULL)
      AND (a.donor_id IS NULL OR d.deleted_at IS NULL)
      AND EXISTS (
        SELECT 1 FROM app.donor_sessions s
        WHERE s.family_id = ${familyId}::uuid AND s.account_id = a.id AND s.revoked_at IS NULL
      )`);
  const row = result.rows[0];
  return row ? { donorId: row.donor_id } : null;
}

// ---------- Link requests (a phone number on a staff-added record) --------------

export type LinkRequestRow = typeof donorLinkRequests.$inferSelect;

export async function insertLinkRequest(ex: Executor, accountId: string, donorId: string, requestedName: string): Promise<LinkRequestRow> {
  const [row] = await ex.insert(donorLinkRequests).values({ accountId, donorId, requestedName }).returning();
  if (!row) throw new Error("Link request insert returned no row");
  return row;
}

export async function findPendingRequest(ex: Executor, accountId: string): Promise<LinkRequestRow | undefined> {
  const [row] = await ex
    .select()
    .from(donorLinkRequests)
    .where(and(eq(donorLinkRequests.accountId, accountId), eq(donorLinkRequests.status, "pending")))
    .limit(1);
  return row;
}

/** The account's most recent request that is still waiting or was rejected (what the donor is told). */
export async function latestOpenOrRejectedRequest(ex: Executor, accountId: string): Promise<LinkRequestRow | undefined> {
  const [row] = await ex
    .select()
    .from(donorLinkRequests)
    .where(and(eq(donorLinkRequests.accountId, accountId), inArray(donorLinkRequests.status, ["pending", "rejected"])))
    .orderBy(desc(donorLinkRequests.createdAt))
    .limit(1);
  return row;
}

export async function wasRejected(ex: Executor, accountId: string, donorId: string): Promise<boolean> {
  const [row] = await ex
    .select({ id: donorLinkRequests.id })
    .from(donorLinkRequests)
    .where(and(eq(donorLinkRequests.accountId, accountId), eq(donorLinkRequests.donorId, donorId), eq(donorLinkRequests.status, "rejected")))
    .limit(1);
  return row !== undefined;
}

/** Closes waiting requests without a staff decision (the donor cancelled, or the record got an account). */
export async function cancelPendingRequests(
  ex: Executor,
  where: { accountId: string } | { donorId: string; exceptId?: string },
  note: string | null,
): Promise<void> {
  const target =
    "accountId" in where
      ? eq(donorLinkRequests.accountId, where.accountId)
      : and(eq(donorLinkRequests.donorId, where.donorId), where.exceptId ? ne(donorLinkRequests.id, where.exceptId) : undefined);
  await ex
    .update(donorLinkRequests)
    .set({ status: "cancelled", decidedAt: sql`now()`, decisionNote: note })
    .where(and(target, eq(donorLinkRequests.status, "pending")));
}

// ---------- Setup codes given by staff ------------------------------------------

export type AccessCodeRow = typeof donorAccessCodes.$inferSelect;

/** The donor's live code (not used, not cancelled, not expired), locked for the transaction. */
export async function findLiveCodeForUpdate(ex: Executor, donorId: string): Promise<AccessCodeRow | undefined> {
  const [row] = await ex
    .select()
    .from(donorAccessCodes)
    .where(
      and(
        eq(donorAccessCodes.donorId, donorId),
        isNull(donorAccessCodes.usedAt),
        isNull(donorAccessCodes.revokedAt),
        gt(donorAccessCodes.expiresAt, sql`now()`),
      ),
    )
    .for("update");
  return row;
}

/** Counts a wrong code; the last allowed try cancels it. Returns the tries used. */
export async function recordWrongCode(ex: Executor, codeId: string, maxAttempts: number): Promise<number> {
  const [row] = await ex
    .update(donorAccessCodes)
    .set({
      attempts: sql`${donorAccessCodes.attempts} + 1`,
      revokedAt: sql`CASE WHEN ${donorAccessCodes.attempts} + 1 >= ${maxAttempts} THEN now() ELSE ${donorAccessCodes.revokedAt} END`,
    })
    .where(eq(donorAccessCodes.id, codeId))
    .returning({ attempts: donorAccessCodes.attempts });
  return row?.attempts ?? maxAttempts;
}

export async function markCodeUsed(ex: Executor, codeId: string): Promise<void> {
  await ex.update(donorAccessCodes).set({ usedAt: sql`now()` }).where(eq(donorAccessCodes.id, codeId));
}

// ---------- Email links -----------------------------------------------

export async function insertEmailToken(
  ex: Executor,
  accountId: string,
  purpose: EmailTokenPurpose,
  tokenHash: Buffer,
  expiresAt: Date,
): Promise<void> {
  await ex.insert(donorEmailTokens).values({ accountId, purpose, tokenHash, expiresAt: expiresAt.toISOString() });
}

/** A link that can still be used: right purpose, unused, not expired. Locked for the transaction. */
export async function findUsableEmailTokenForUpdate(ex: Executor, tokenHash: Buffer, purpose: EmailTokenPurpose) {
  const [row] = await ex
    .select()
    .from(donorEmailTokens)
    .where(
      and(
        eq(donorEmailTokens.tokenHash, tokenHash),
        eq(donorEmailTokens.purpose, purpose),
        isNull(donorEmailTokens.usedAt),
        gt(donorEmailTokens.expiresAt, sql`now()`),
      ),
    )
    .for("update");
  return row;
}

/** When a link stops working, if it can still be used: unused, not expired, for an active account. */
export async function findUsableEmailTokenExpiry(ex: Executor, tokenHash: Buffer, purpose: EmailTokenPurpose): Promise<string | undefined> {
  const [row] = await ex
    .select({ expiresAt: donorEmailTokens.expiresAt })
    .from(donorEmailTokens)
    .innerJoin(donorAccounts, eq(donorAccounts.id, donorEmailTokens.accountId))
    .where(
      and(
        eq(donorEmailTokens.tokenHash, tokenHash),
        eq(donorEmailTokens.purpose, purpose),
        isNull(donorEmailTokens.usedAt),
        gt(donorEmailTokens.expiresAt, sql`now()`),
        eq(donorAccounts.isActive, true),
      ),
    )
    .limit(1);
  return row?.expiresAt;
}

/** Marks every outstanding link of that purpose as used (the one presented, and any siblings). */
export async function consumeEmailTokens(ex: Executor, accountId: string, purpose: EmailTokenPurpose): Promise<void> {
  await ex
    .update(donorEmailTokens)
    .set({ usedAt: sql`now()` })
    .where(and(eq(donorEmailTokens.accountId, accountId), eq(donorEmailTokens.purpose, purpose), isNull(donorEmailTokens.usedAt)));
}
