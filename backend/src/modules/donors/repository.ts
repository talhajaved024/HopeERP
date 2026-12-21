import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { DonorCreate, DonorListQuery, DonorUpdate } from "@hope/shared";
import type { Executor } from "../../db/client";
import {
  donationAllocations,
  donations,
  donors,
  payments,
  projects,
  receipts,
} from "../../db/tables";
import type { CursorKey } from "../../lib/pagination";
import { emailLookup, normalisePhone, phoneLookup, sealContacts } from "./contacts";
import { donationsInScope, donorsOwned, type RecordScope } from "../access/scope";

export type DonorRow = typeof donors.$inferSelect;

const active = isNull(donors.deletedAt);

/** Escapes LIKE wildcards so user input is matched literally. */
function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function list(
  ex: Executor,
  query: DonorListQuery,
  cursor: CursorKey | undefined,
  scope: RecordScope,
): Promise<DonorRow[]> {
  const where: SQL[] = [active];
  if (query.country) where.push(eq(donors.country, query.country));
  if (query.city) where.push(sql`lower(${donors.city}) = lower(${query.city})`);
  if (query.search) {
    const contains = `%${likeLiteral(query.search)}%`;
    const prefix = `${likeLiteral(query.search)}%`;
    // Trigram similarity (GIN index) catches typos — "Aly Kan" finds "Ali Khan". Email and phone
    // are encrypted: they match only in full, through their blind index (donors/contacts.ts).
    const exact: SQL[] = [];
    // Contacts belong to the donor's owner: a full email or phone finds only donors the caller
    // added (or any donor, for a role that sees all records), so it cannot reveal whose they are.
    const owned = donorsOwned(scope);
    const withOwner = (match: SQL) => (owned ? sql`(${match} AND ${owned})` : match);
    if (query.search.includes("@")) exact.push(withOwner(sql`${donors.emailHash} = ${emailLookup(query.search)}`));
    if (normalisePhone(query.search).length >= 7) exact.push(withOwner(sql`${donors.phoneHash} = ${phoneLookup(query.search)}`));
    where.push(
      sql`(${donors.fullName} % ${query.search}
           OR ${donors.fullName} ILIKE ${contains}
           OR ${donors.donorCode} ILIKE ${prefix}
           ${exact.length > 0 ? sql` OR ${sql.join(exact, sql` OR `)}` : sql``})`,
    );
  }
  if (cursor) {
    where.push(
      sql`(${donors.createdAt}, ${donors.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`,
    );
  }
  return ex
    .select()
    .from(donors)
    .where(and(...where))
    .orderBy(desc(donors.createdAt), desc(donors.id))
    .limit(query.limit + 1);
}

/** Held until the donation is saved: a second new donation for this donor waits (see `warnIfDuplicate`). */
export async function lockForNewDonation(ex: Executor, id: string): Promise<void> {
  await ex.select({ id: donors.id }).from(donors).where(eq(donors.id, id)).for("no key update");
}

export async function findActiveById(ex: Executor, id: string): Promise<DonorRow | undefined> {
  const [row] = await ex
    .select()
    .from(donors)
    .where(and(eq(donors.id, id), active))
    .limit(1);
  return row;
}

export async function insert(ex: Executor, input: DonorCreate, createdBy: string): Promise<DonorRow> {
  const [row] = await ex
    .insert(donors)
    .values({
      donorCode: sql`app.next_donor_code()`,
      fullName: input.fullName,
      gender: input.gender ?? null,
      ...sealContacts({ email: input.email ?? null, phone: input.phone ?? null }),
      city: input.city ?? null,
      country: input.country ?? null,
      notes: input.notes ?? null,
      createdBy,
    })
    .returning();
  if (!row) throw new Error("Donor insert returned no row");
  return row;
}

/** Locks the donor for an edit. Undefined when it does not exist or was removed. */
export async function lockRevision(ex: Executor, id: string): Promise<number | undefined> {
  const [row] = await ex.select({ revision: donors.revision }).from(donors).where(and(eq(donors.id, id), active)).for("update");
  return row?.revision;
}

export async function update(
  ex: Executor,
  id: string,
  patch: DonorUpdate,
  options: { newNumber?: boolean } = {},
): Promise<DonorRow | undefined> {
  const [row] = await ex
    .update(donors)
    .set({
      // A donor that shared its number before the rule (0048) and now gets its own is covered by it.
      ...(options.newNumber ? { phoneSharedBeforeRule: false } : {}),
      ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
      ...(patch.gender !== undefined ? { gender: patch.gender } : {}),
      ...sealContacts({ email: patch.email, phone: patch.phone }),
      ...(patch.city !== undefined ? { city: patch.city } : {}),
      ...(patch.country !== undefined ? { country: patch.country } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    })
    .where(and(eq(donors.id, id), active))
    .returning();
  return row;
}

/** Soft delete: history (donations, receipts) stays intact. */
export async function softDelete(ex: Executor, id: string): Promise<boolean> {
  const rows = await ex
    .update(donors)
    .set({ deletedAt: sql`now()` })
    .where(and(eq(donors.id, id), active))
    .returning({ id: donors.id });
  return rows.length === 1;
}

// ---------- Timeline --------------------------------------------------

const TIMELINE_LIMIT = 500;

export function timelineDonations(ex: Executor, donorId: string, scope: RecordScope) {
  return ex
    .select({
      id: donations.id,
      at: donations.createdAt,
      amount: donations.amount,
      currency: donations.currency,
      status: donations.status,
      purpose: donations.purpose,
    })
    .from(donations)
    .where(and(eq(donations.donorId, donorId), donationsInScope(scope)))
    .orderBy(desc(donations.createdAt))
    .limit(TIMELINE_LIMIT);
}

export function timelinePayments(ex: Executor, donorId: string, scope: RecordScope) {
  return ex
    .select({
      id: payments.id,
      at: payments.createdAt,
      donationId: payments.donationId,
      amount: payments.amount,
      currency: donations.currency,
      method: payments.method,
      transactionRef: payments.transactionRef,
      isReversed: payments.isReversed,
    })
    .from(payments)
    .innerJoin(donations, eq(donations.id, payments.donationId))
    .where(and(eq(donations.donorId, donorId), donationsInScope(scope)))
    .orderBy(desc(payments.createdAt))
    .limit(TIMELINE_LIMIT);
}

export function timelineReceipts(ex: Executor, donorId: string, scope: RecordScope) {
  return ex
    .select({
      id: receipts.id,
      at: receipts.createdAt,
      donationId: receipts.donationId,
      amount: receipts.amount,
      currency: receipts.currency,
      receiptNo: receipts.receiptNo,
      status: receipts.status,
    })
    .from(receipts)
    .innerJoin(donations, eq(donations.id, receipts.donationId))
    .where(and(eq(donations.donorId, donorId), donationsInScope(scope)))
    .orderBy(desc(receipts.createdAt))
    .limit(TIMELINE_LIMIT);
}

export function timelineAllocations(ex: Executor, donorId: string, scope: RecordScope) {
  return ex
    .select({
      id: donationAllocations.id,
      at: donationAllocations.allocatedAt,
      donationId: donationAllocations.donationId,
      amount: donationAllocations.amount,
      currency: donations.currency,
      projectId: projects.id,
      projectCode: projects.projectCode,
      projectTitle: projects.title,
    })
    .from(donationAllocations)
    .innerJoin(donations, eq(donations.id, donationAllocations.donationId))
    .innerJoin(projects, eq(projects.id, donationAllocations.projectId))
    .where(and(eq(donations.donorId, donorId), donationsInScope(scope)))
    .orderBy(desc(donationAllocations.allocatedAt))
    .limit(TIMELINE_LIMIT);
}
