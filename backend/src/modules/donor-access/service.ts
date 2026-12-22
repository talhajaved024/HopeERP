import { randomInt } from "node:crypto";
import { and, eq, gt, isNull, sql, type SQL } from "drizzle-orm";
import {
  DONOR_ACCESS_CODE_ALPHABET,
  DONOR_ACCESS_CODE_LENGTH,
  DONOR_ACCESS_CODE_MAX_ATTEMPTS,
  DONOR_ACCESS_CODE_TTL_DAYS,
  formatAccessCode,
  type DonorAccessCodeIssued,
  type DonorLinkRequest,
  type DonorLinkRequestListQuery,
  type DonorLinkRequestStatus,
  type DonorPortalAccess,
  type Paginated,
  type PortalAccessStatus,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { donorAccessCodes, donorAccounts, donorLinkRequests, donors } from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { decryptField } from "../../lib/crypto";
import { addDays, toIso } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { conflict, notFound } from "../../lib/problem";
import { ownsDonor, type RecordScope } from "../access/scope";
import { accessCodeLookup } from "../donors/contacts";
import { getCatalog } from "../lookups/catalog";
import * as portalRepo from "../donor-portal/repository";

/**
 * Portal access as staff manage it (owner's rules, 16 Dec 2026):
 *  - staff give a donor a one-time setup code; with it and their Donor ID the donor chooses a
 *    password (7 days, 5 tries, a new code cancels the old one);
 *  - a donor account whose phone number is on a staff-added record waits for staff to confirm the
 *    link before it sees that record's history.
 * Who may: `donors:write` and the donor's owner (the data scope of 4 Dec 2026). Anyone with
 * `donors:read` sees whether a donor has portal access, never the email unless they own the record.
 */

/** Who the reader is, for the super-admin rule: a super admin's name is shown only to super admins. */
export interface Reader {
  role: string;
  scope: RecordScope;
  canWrite: boolean;
}

async function readerIsSuper(role: string): Promise<boolean> {
  return (await getCatalog()).roles.get(role)?.isSuper ?? false;
}

/** The name of a staff member, unless they are a super admin and the reader is not. */
export const staffName = (column: SQL) => sql<{ name: string | null; isSuper: boolean } | null>`(
  SELECT json_build_object('name', u.full_name, 'isSuper', COALESCE(r.is_super, false))
  FROM app.users u LEFT JOIN app.roles r ON r.code = u.role WHERE u.id = ${column})`;

export const visibleName = (value: { name: string | null; isSuper: boolean } | null, superReader: boolean) =>
  value && (!value.isSuper || superReader) ? value.name : null;

/** A one-time code from an alphabet without look-alike characters (no 0/O, 1/I/L). */
function newCode(): string {
  let code = "";
  for (let i = 0; i < DONOR_ACCESS_CODE_LENGTH; i += 1) code += DONOR_ACCESS_CODE_ALPHABET[randomInt(DONOR_ACCESS_CODE_ALPHABET.length)];
  return code;
}

async function activeDonor(ex: Executor, donorId: string) {
  const [row] = await ex
    .select({ id: donors.id, donorCode: donors.donorCode, fullName: donors.fullName, createdBy: donors.createdBy })
    .from(donors)
    .where(and(eq(donors.id, donorId), isNull(donors.deletedAt)))
    .limit(1);
  if (!row) throw notFound("Donor");
  return row;
}

// ---------- Link requests ----------------------------------------------

type RequestRow = {
  id: string;
  donorId: string;
  donorCode: string;
  donorName: string;
  donorCreatedBy: string | null;
  requestedName: string;
  accountEmailEnc: Buffer | null;
  google: boolean;
  status: string;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: { name: string | null; isSuper: boolean } | null;
  decisionNote: string | null;
};

const requestColumns = {
  id: donorLinkRequests.id,
  donorId: donorLinkRequests.donorId,
  donorCode: donors.donorCode,
  donorName: donors.fullName,
  donorCreatedBy: donors.createdBy,
  requestedName: donorLinkRequests.requestedName,
  accountEmailEnc: donorAccounts.emailEnc,
  google: sql<boolean>`${donorAccounts.googleSub} IS NOT NULL`,
  status: donorLinkRequests.status,
  createdAt: donorLinkRequests.createdAt,
  decidedAt: donorLinkRequests.decidedAt,
  decidedBy: staffName(sql`${donorLinkRequests.decidedBy}`),
  decisionNote: donorLinkRequests.decisionNote,
};

function requestQuery(ex: Executor) {
  return ex
    .select(requestColumns)
    .from(donorLinkRequests)
    .innerJoin(donors, eq(donors.id, donorLinkRequests.donorId))
    .innerJoin(donorAccounts, eq(donorAccounts.id, donorLinkRequests.accountId));
}

function toRequest(row: RequestRow, reader: Reader, superReader: boolean): DonorLinkRequest {
  const owns = reader.canWrite && ownsDonor(row.donorCreatedBy, reader.scope);
  return {
    id: row.id,
    donorId: row.donorId,
    donorCode: row.donorCode,
    donorName: row.donorName,
    requestedName: row.requestedName,
    requestedEmail: owns && row.accountEmailEnc ? decryptField(row.accountEmailEnc) : null,
    signInMethod: row.google ? "google" : "password",
    status: row.status as DonorLinkRequestStatus,
    createdAt: toIso(row.createdAt),
    decidedAt: row.decidedAt ? toIso(row.decidedAt) : null,
    decidedByName: visibleName(row.decidedBy, superReader),
    decisionNote: row.decisionNote,
  };
}

/** GET /donor-link-requests — the requests for donors the reader owns, newest first. */
export async function listRequests(query: DonorLinkRequestListQuery, reader: Reader): Promise<Paginated<DonorLinkRequest>> {
  const after = decodeCursor("donor-link-requests", query.cursor);
  const rows = (await requestQuery(db)
    .where(
      and(
        query.status === "all" ? undefined : eq(donorLinkRequests.status, query.status),
        reader.scope.all ? undefined : eq(donors.createdBy, reader.scope.userId),
        isNull(donors.deletedAt),
        after
          ? sql`(${donorLinkRequests.createdAt}, ${donorLinkRequests.id}) < (${after[0]}::timestamptz, ${after[1]}::uuid)`
          : undefined,
      ),
    )
    .orderBy(sql`${donorLinkRequests.createdAt} DESC, ${donorLinkRequests.id} DESC`)
    .limit(query.limit + 1)) as RequestRow[];
  const superReader = await readerIsSuper(reader.role);
  return toPage(rows, query.limit, "donor-link-requests", (r) => [r.createdAt, r.id], (r) => toRequest(r, reader, superReader));
}

/** The request, locked, if the actor may decide it; 404 otherwise (as for any record out of scope). */
async function decidable(tx: Executor, id: string, scope: RecordScope) {
  const [request] = await tx.select().from(donorLinkRequests).where(eq(donorLinkRequests.id, id)).for("update");
  const [donor] = request
    ? await tx.select({ createdBy: donors.createdBy, deletedAt: donors.deletedAt }).from(donors).where(eq(donors.id, request.donorId))
    : [];
  if (!request || !donor || !ownsDonor(donor.createdBy, scope)) throw notFound("Link request");
  if (request.status !== "pending") throw conflict("This request has already been decided");
  if (donor.deletedAt) throw conflict("This donor record has been removed");
  return request;
}

async function oneRequest(ex: Executor, id: string, reader: Reader): Promise<DonorLinkRequest> {
  const [row] = (await requestQuery(ex).where(eq(donorLinkRequests.id, id)).limit(1)) as RequestRow[];
  if (!row) throw notFound("Link request");
  return toRequest(row, reader, await readerIsSuper(reader.role));
}

/**
 * The record is the donor's: the account is linked to it and sees its history from now on. Other
 * accounts waiting for the same record are refused at once.
 */
export async function confirmRequest(id: string, actor: Actor & { id: string }, reader: Reader): Promise<DonorLinkRequest> {
  await withAuditTx(actor, async (tx) => {
    const request = await decidable(tx, id, reader.scope);
    const account = await portalRepo.findByIdForUpdate(tx, request.accountId);
    if (!account || !account.isActive) throw conflict("This donor account has been closed");
    if (await portalRepo.accountExistsForDonor(tx, request.donorId)) {
      throw conflict("This donor record already has a portal account");
    }
    await portalRepo.updateAccount(tx, account.id, { donorId: request.donorId });
    await tx
      .update(donorLinkRequests)
      .set({ status: "confirmed", decidedBy: actor.id, decidedAt: sql`now()` })
      .where(eq(donorLinkRequests.id, id));
    await tx
      .update(donorLinkRequests)
      .set({ status: "rejected", decidedBy: actor.id, decidedAt: sql`now()`, decisionNote: "The record was linked to another account." })
      .where(and(eq(donorLinkRequests.donorId, request.donorId), eq(donorLinkRequests.status, "pending")));
    await audit(tx, {
      action: "DONOR_LINK_CONFIRMED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "donors",
      recordId: request.donorId,
      data: { donorAccountId: account.id, requestId: id },
    });
  });
  return oneRequest(db, id, reader);
}

/** Not the donor's record (or staff cannot tell): the account stays unlinked and may try another number. */
export async function rejectRequest(
  id: string,
  note: string | undefined,
  actor: Actor & { id: string },
  reader: Reader,
): Promise<DonorLinkRequest> {
  await withAuditTx(actor, async (tx) => {
    const request = await decidable(tx, id, reader.scope);
    await tx
      .update(donorLinkRequests)
      .set({ status: "rejected", decidedBy: actor.id, decidedAt: sql`now()`, decisionNote: note ?? null })
      .where(eq(donorLinkRequests.id, id));
    await audit(tx, {
      action: "DONOR_LINK_REJECTED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "donors",
      recordId: request.donorId,
      data: { donorAccountId: request.accountId, requestId: id },
    });
  });
  return oneRequest(db, id, reader);
}

// ---------- A donor record's portal access ---------------------------------

export async function getPortalAccess(donorId: string, reader: Reader): Promise<DonorPortalAccess> {
  const donor = await activeDonor(db, donorId);
  const owns = ownsDonor(donor.createdBy, reader.scope);
  const canManage = reader.canWrite && owns;
  const superReader = await readerIsSuper(reader.role);

  const account = await portalRepo.findByDonorId(db, donorId);
  const [code] = await db
    .select({
      createdAt: donorAccessCodes.createdAt,
      expiresAt: donorAccessCodes.expiresAt,
      attempts: donorAccessCodes.attempts,
      createdBy: staffName(sql`${donorAccessCodes.createdBy}`),
    })
    .from(donorAccessCodes)
    .where(
      and(
        eq(donorAccessCodes.donorId, donorId),
        isNull(donorAccessCodes.usedAt),
        isNull(donorAccessCodes.revokedAt),
        gt(donorAccessCodes.expiresAt, sql`now()`),
      ),
    )
    .limit(1);
  const pending = canManage
    ? ((await requestQuery(db)
        .where(and(eq(donorLinkRequests.donorId, donorId), eq(donorLinkRequests.status, "pending")))
        .orderBy(sql`${donorLinkRequests.createdAt} ASC`)) as RequestRow[])
    : [];

  const status: PortalAccessStatus = account
    ? account.isActive
      ? "active"
      : "inactive"
    : code
      ? "code_issued"
      : pending.length > 0
        ? "pending"
        : "none";

  return {
    status,
    account: account
      ? {
          isActive: account.isActive,
          createdAt: toIso(account.createdAt),
          lastLoginAt: account.lastLoginAt ? toIso(account.lastLoginAt) : null,
          hasPassword: account.passwordHash !== null,
          google: account.googleSub !== null,
          setUpWithCode: account.activatedByCodeAt !== null,
          email: owns && account.emailEnc ? decryptField(account.emailEnc) : null,
        }
      : null,
    code: code
      ? {
          createdAt: toIso(code.createdAt),
          expiresAt: toIso(code.expiresAt),
          attemptsLeft: Math.max(DONOR_ACCESS_CODE_MAX_ATTEMPTS - code.attempts, 0),
          createdByName: visibleName(code.createdBy, superReader),
        }
      : null,
    pendingRequests: pending.map((r) => toRequest(r, reader, superReader)),
    canManage,
  };
}

/**
 * A new setup code for the donor, shown once. Cancels any earlier code. If the donor already has
 * an account the code sets a new password for it (a donor without an email address recovers this
 * way); a deactivated account is not reopened.
 */
export async function issueCode(donorId: string, actor: Actor & { id: string }): Promise<DonorAccessCodeIssued> {
  return withAuditTx(actor, async (tx) => {
    const donor = await activeDonor(tx, donorId);
    const account = await portalRepo.findByDonorId(tx, donorId);
    if (account && !account.isActive) throw conflict("This donor's portal account has been deactivated");
    await revokeLive(tx, donorId);
    const code = newCode();
    const expiresAt = addDays(new Date(), DONOR_ACCESS_CODE_TTL_DAYS);
    await tx.insert(donorAccessCodes).values({
      donorId,
      codeHash: accessCodeLookup(code),
      expiresAt: expiresAt.toISOString(),
      createdBy: actor.id,
    });
    await audit(tx, {
      action: "DONOR_ACCESS_CODE_ISSUED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "donors",
      recordId: donorId,
      data: { resetsExistingAccount: account !== undefined },
    });
    return {
      donorCode: donor.donorCode,
      fullName: donor.fullName,
      code: formatAccessCode(code),
      expiresAt: expiresAt.toISOString(),
      resetsExistingAccount: account !== undefined,
    };
  });
}

async function revokeLive(tx: Executor, donorId: string): Promise<number> {
  const rows = await tx
    .update(donorAccessCodes)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(donorAccessCodes.donorId, donorId), isNull(donorAccessCodes.usedAt), isNull(donorAccessCodes.revokedAt)))
    .returning({ id: donorAccessCodes.id });
  return rows.length;
}

/** Cancels the donor's unused code, if there is one. Idempotent. */
export async function revokeCode(donorId: string, actor: Actor & { id: string }): Promise<void> {
  await withAuditTx(actor, async (tx) => {
    await activeDonor(tx, donorId);
    if ((await revokeLive(tx, donorId)) === 0) return;
    await audit(tx, {
      action: "DONOR_ACCESS_CODE_REVOKED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "donors",
      recordId: donorId,
    });
  });
}
