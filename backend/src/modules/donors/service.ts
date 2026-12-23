import type {
  Donor,
  DonorCreate,
  DonorListQuery,
  DonorTimeline,
  DonorTimelineEvent,
  DonorUpdate,
  Paginated,
} from "@hope/shared";
import { and, eq, isNull, ne } from "drizzle-orm";
import { db, type Executor } from "../../db/client";
import { donors } from "../../db/tables";
import { withAuditTx, type Actor } from "../../db/tx";
import { toIso } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { assertUnchanged, conflict, isUniqueViolation, notFound } from "../../lib/problem";
import { openContacts, phoneLookup } from "./contacts";
import { notify } from "../notifications/events";
import { ownsDonor, type RecordScope } from "../access/scope";
import * as repo from "./repository";
import type { DonorRow } from "./repository";

const CURSOR_SCOPE = "donors";

/**
 * `country` is char(2) in the database; trim defensively. Email and phone are opened only for
 * the donor's owner (or a role that sees all records); everyone else gets the shared fields.
 */
export function toDonor(row: DonorRow, scope: RecordScope): Donor {
  const mine = ownsDonor(row.createdBy, scope);
  return {
    id: row.id,
    donorCode: row.donorCode,
    fullName: row.fullName,
    gender: row.gender === "female" || row.gender === "male" ? row.gender : null,
    ...(mine ? openContacts(row) : { email: null, phone: null }),
    mine,
    city: row.city,
    country: row.country?.trim() ?? null,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    revision: row.revision,
  };
}

export async function listDonors(query: DonorListQuery, scope: RecordScope): Promise<Paginated<Donor>> {
  const rows = await repo.list(db, query, decodeCursor(CURSOR_SCOPE, query.cursor), scope);
  return toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.createdAt, r.id], (row) => toDonor(row, scope));
}

export async function getDonor(id: string, scope: RecordScope): Promise<Donor> {
  const row = await repo.findActiveById(db, id);
  if (!row) throw notFound("Donor");
  return toDonor(row, scope);
}

const PHONE_UNIQUE = "donors_phone_hash_uq";

/**
 * One active donor per phone number (owner's rule, 16 Dec 2026): the number is how a donor's
 * portal account finds its record. Applies to new and changed numbers only: donors that already
 * shared a number that day keep it (`phone_shared_before_rule`, migration 0048), but nobody else
 * may take it. Names the donor that has it (names and Donor IDs are shared with all staff; the
 * number itself is the one just typed). Returns whether the number is checked (new or changed).
 */
async function assertPhoneFree(ex: Executor, phone: string | null | undefined, exceptId?: string): Promise<boolean> {
  if (!phone) return false;
  if (exceptId) {
    const [own] = await ex.select({ phoneHash: donors.phoneHash }).from(donors).where(eq(donors.id, exceptId)).limit(1);
    // Saving a donor with the number it already has is not a new claim on it.
    if (own?.phoneHash && Buffer.compare(Buffer.from(own.phoneHash), phoneLookup(phone)) === 0) return false;
  }
  const [taken] = await ex
    .select({ donorCode: donors.donorCode, fullName: donors.fullName })
    .from(donors)
    .where(and(eq(donors.phoneHash, phoneLookup(phone)), isNull(donors.deletedAt), exceptId ? ne(donors.id, exceptId) : undefined))
    .orderBy(donors.donorCode)
    .limit(1);
  if (taken) throw phoneTaken(`This phone number is already on donor ${taken.donorCode} (${taken.fullName})`);
  return true;
}

const phoneTaken = (message = "This phone number is already on another donor") =>
  conflict(message, [{ path: "phone", message }]);

/** A parallel request took the number between the check and the write. */
export function rethrowPhoneTaken(err: unknown): never {
  if (isUniqueViolation(err, PHONE_UNIQUE)) throw phoneTaken();
  throw err;
}

/** `ownerId`: who the donor belongs to — the signed-in user, or the viewed user inside a view. */
export async function createDonor(input: DonorCreate, actor: Actor & { id: string }, ownerId: string): Promise<Donor> {
  return withAuditTx(actor, (tx) => insertDonor(tx, input, actor, ownerId)).catch(rethrowPhoneTaken);
}

/** `createDonor` inside the caller's transaction (which then handles `rethrowPhoneTaken` itself). */
export async function insertDonor(tx: Executor, input: DonorCreate, actor: Actor & { id: string }, ownerId: string): Promise<Donor> {
  await assertPhoneFree(tx, input.phone);
  const donor = toDonor(await repo.insert(tx, input, ownerId), { userId: ownerId, all: false, ownerIds: [ownerId] });
  await notify(tx, {
    kind: "donor_created",
    actorId: actor.id,
    entity: { type: "donor", id: donor.id },
    summary: { subject: donor.fullName, code: donor.donorCode },
  });
  return donor;
}

export async function updateDonor(id: string, patch: DonorUpdate, actor: Actor, scope: RecordScope): Promise<Donor> {
  return withAuditTx(actor, async (tx) => {
    const revision = await repo.lockRevision(tx, id);
    if (revision === undefined) throw notFound("Donor");
    assertUnchanged("donor", patch.expectedRevision, revision);
    const newNumber = await assertPhoneFree(tx, patch.phone, id);
    const row = await repo.update(tx, id, patch, { newNumber });
    if (!row) throw notFound("Donor");
    return toDonor(row, scope);
  }).catch(rethrowPhoneTaken);
}

export async function deleteDonor(id: string, actor: Actor): Promise<void> {
  await withAuditTx(actor, async (tx) => {
    if (!(await repo.softDelete(tx, id))) throw notFound("Donor");
  });
}

/** Only the donations in the caller's scope, and what hangs off them. */
export async function getTimeline(donorId: string, scope: RecordScope): Promise<DonorTimeline> {
  if (!(await repo.findActiveById(db, donorId))) throw notFound("Donor");

  const [donationRows, paymentRows, receiptRows, allocationRows] = await Promise.all([
    repo.timelineDonations(db, donorId, scope),
    repo.timelinePayments(db, donorId, scope),
    repo.timelineReceipts(db, donorId, scope),
    repo.timelineAllocations(db, donorId, scope),
  ]);

  const events: DonorTimelineEvent[] = [
    ...donationRows.map(
      (r): DonorTimelineEvent => ({
        type: "donation",
        id: r.id,
        at: toIso(r.at),
        donationId: r.id,
        amount: r.amount,
        currency: r.currency,
        status: r.status,
        purpose: r.purpose,
      }),
    ),
    ...paymentRows.map(
      (r): DonorTimelineEvent => ({ type: "payment", ...r, at: toIso(r.at) }),
    ),
    ...receiptRows.map(
      (r): DonorTimelineEvent => ({ type: "receipt", ...r, at: toIso(r.at) }),
    ),
    ...allocationRows.map(
      (r): DonorTimelineEvent => ({ type: "allocation", ...r, at: toIso(r.at) }),
    ),
  ];
  events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return { events };
}
