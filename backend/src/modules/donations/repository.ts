import { and, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import type { DonationCreate, DonationListQuery } from "@hope/shared";
import type { Executor } from "../../db/client";
import { campaigns, donationAllocations, donations, donors } from "../../db/tables";
import type { CursorKey } from "../../lib/pagination";
import { donationsInScope, type RecordScope } from "../access/scope";

/** Total allocated to projects for the donation row in scope (always joined, so `donations.id` is qualified). */
const allocatedSum = sql`COALESCE((SELECT sum(a.amount) FROM app.donation_allocations a WHERE a.donation_id = ${donations.id}), 0)`;

const donationColumns = {
  id: donations.id,
  donorId: donations.donorId,
  donorName: donors.fullName,
  donorCode: donors.donorCode,
  campaignId: donations.campaignId,
  campaignName: campaigns.name,
  donationDate: donations.donationDate,
  amount: donations.amount,
  currency: donations.currency,
  amountPaid: donations.amountPaid,
  status: donations.status,
  purpose: donations.purpose,
  // bigint in the database; well inside the range a JS number holds exactly.
  recordNo: sql<number>`${donations.recordNo}::int`,
  beneficiaryName: donations.beneficiaryName,
  notes: donations.notes,
  paymentMode: donations.paymentMode,
  source: donations.sourceCode,
  sourceLabel: sql<string | null>`(SELECT s.label FROM app.donation_sources s WHERE s.code = ${donations.sourceCode})`,
  referenceCode: donations.referenceCode,
  receivedVia: donations.receivedVia,
  projectNameCode: donations.projectNameCode,
  projectNameLabel: sql<string | null>`(SELECT n.label FROM app.project_names n WHERE n.code = ${donations.projectNameCode})`,
  projectTypeCode: donations.projectTypeCode,
  projectTypeLabel: sql<string | null>`(SELECT t.label FROM app.project_types t WHERE t.code = ${donations.projectTypeCode})`,
  // The sheet's Project column: the projects this donation is allocated to, oldest first.
  projects: sql<string[]>`COALESCE((SELECT array_agg(p.title ORDER BY a.allocated_at) FROM app.donation_allocations a
                          JOIN app.projects p ON p.id = a.project_id WHERE a.donation_id = ${donations.id}), '{}'::text[])`,
  // Paid Via: the method of the latest payment that still counts.
  paidVia: sql<string | null>`(SELECT pm.method FROM app.payments pm WHERE pm.donation_id = ${donations.id} AND NOT pm.is_reversed
                             ORDER BY pm.payment_date DESC, pm.created_at DESC LIMIT 1)`,
  // Receipt Status: the receipt issued for it, unless voided.
  receiptNo: sql<string | null>`(SELECT r.receipt_no FROM app.receipts r WHERE r.donation_id = ${donations.id} AND r.status <> 'voided' LIMIT 1)`,
  proofCount: sql<number>`(SELECT count(*) FROM app.donation_proofs pr WHERE pr.donation_id = ${donations.id})::int`,
  // Representative: who recorded it. A super admin's name is never shown to anyone else.
  recordedByName: sql<string | null>`(SELECT u.full_name FROM app.users u WHERE u.id = ${donations.createdBy})`,
  recordedBySuper: sql<boolean>`COALESCE((SELECT ro.is_super FROM app.users u JOIN app.roles ro ON ro.code = u.role WHERE u.id = ${donations.createdBy}), false)`,
  /** The donation's owner (migration 0043): who sees it when their role sees only their own. */
  createdBy: donations.createdBy,
  createdAt: donations.createdAt,
  updatedAt: donations.updatedAt,
  revision: donations.revision,
  amountAllocated: sql<string>`${allocatedSum}::numeric(14,2)::text`,
};

function selectDonations(ex: Executor) {
  return ex
    .select(donationColumns)
    .from(donations)
    .innerJoin(donors, eq(donors.id, donations.donorId))
    .leftJoin(campaigns, eq(campaigns.id, donations.campaignId));
}

export type DonationRow = Awaited<ReturnType<typeof selectDonations>>[number];

export function list(
  ex: Executor,
  query: DonationListQuery,
  cursor: CursorKey | undefined,
  scope: RecordScope,
): Promise<DonationRow[]> {
  const where: (SQL | undefined)[] = [donationsInScope(scope)];
  if (query.status) where.push(eq(donations.status, query.status));
  if (query.from) where.push(gte(donations.donationDate, query.from));
  if (query.to) where.push(lte(donations.donationDate, query.to));
  if (query.donorId) where.push(eq(donations.donorId, query.donorId));
  if (query.campaignId) where.push(eq(donations.campaignId, query.campaignId));
  if (query.recordNo !== undefined) where.push(sql`${donations.recordNo} = ${query.recordNo}`);
  if (query.source) where.push(eq(donations.sourceCode, query.source));
  if (query.unallocated) where.push(sql`${donations.amount} > ${allocatedSum}`);
  if (cursor) {
    where.push(
      sql`(${donations.donationDate}, ${donations.id}) < (${cursor[0]}::date, ${cursor[1]}::uuid)`,
    );
  }
  return selectDonations(ex)
    .where(and(...where))
    .orderBy(desc(donations.donationDate), desc(donations.id))
    .limit(query.limit + 1);
}

export async function findById(ex: Executor, id: string): Promise<DonationRow | undefined> {
  const [row] = await selectDonations(ex).where(eq(donations.id, id)).limit(1);
  return row;
}

/** Record numbers of this donor's donations with the same amount and date, newest first (any owner). */
export async function sameDetails(ex: Executor, input: Pick<DonationCreate, "donorId" | "amount" | "currency" | "donationDate">): Promise<number[]> {
  const rows = await ex
    .select({ recordNo: sql<number>`${donations.recordNo}::int` })
    .from(donations)
    .where(
      and(
        eq(donations.donorId, input.donorId),
        eq(donations.donationDate, input.donationDate),
        eq(donations.currency, input.currency),
        sql`${donations.amount} = ${input.amount}::numeric`,
      ),
    )
    .orderBy(desc(donations.recordNo))
    .limit(3);
  return rows.map((r) => r.recordNo);
}

export async function findByIdempotencyKey(
  ex: Executor,
  key: string,
): Promise<DonationRow | undefined> {
  const [row] = await selectDonations(ex).where(eq(donations.idempotencyKey, key)).limit(1);
  return row;
}

/** Locks the donation row for the rest of the transaction. */
export async function lockById(ex: Executor, id: string) {
  const [row] = await ex
    .select({
      id: donations.id,
      revision: donations.revision,
      amount: donations.amount,
      amountPaid: donations.amountPaid,
      currency: donations.currency,
      projectNameCode: donations.projectNameCode,
      projectTypeCode: donations.projectTypeCode,
    })
    .from(donations)
    .where(eq(donations.id, id))
    .for("update");
  return row;
}

export async function insert(
  ex: Executor,
  input: DonationCreate,
  idempotencyKey: string,
  createdBy: string,
): Promise<string> {
  const [row] = await ex
    .insert(donations)
    .values({
      donorId: input.donorId,
      campaignId: input.campaignId ?? null,
      donationDate: input.donationDate,
      amount: input.amount,
      currency: input.currency,
      // amount_paid and status are maintained by the payments trigger.
      amountPaid: "0",
      purpose: input.purpose ?? null,
      beneficiaryName: input.beneficiaryName ?? null,
      notes: input.notes ?? null,
      paymentMode: input.paymentMode ?? null,
      sourceCode: input.source ?? null,
      referenceCode: input.referenceCode ?? null,
      receivedVia: input.receivedVia ?? null,
      projectNameCode: input.projectNameCode ?? null,
      projectTypeCode: input.projectTypeCode ?? null,
      idempotencyKey,
      createdBy,
    })
    .returning({ id: donations.id });
  if (!row) throw new Error("Donation insert returned no row");
  return row.id;
}

export interface DonationPatch {
  campaignId?: string | null;
  donationDate?: string;
  amount?: string;
  purpose?: string | null;
  beneficiaryName?: string | null;
  notes?: string | null;
  paymentMode?: string | null;
  source?: string | null;
  referenceCode?: string | null;
  receivedVia?: string | null;
  projectNameCode?: string | null;
  projectTypeCode?: string | null;
}

export async function update(ex: Executor, id: string, patch: DonationPatch): Promise<void> {
  await ex
    .update(donations)
    .set({
      ...(patch.campaignId !== undefined ? { campaignId: patch.campaignId } : {}),
      ...(patch.donationDate !== undefined ? { donationDate: patch.donationDate } : {}),
      ...(patch.purpose !== undefined ? { purpose: patch.purpose } : {}),
      ...(patch.beneficiaryName !== undefined ? { beneficiaryName: patch.beneficiaryName } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.paymentMode !== undefined ? { paymentMode: patch.paymentMode } : {}),
      ...(patch.source !== undefined ? { sourceCode: patch.source } : {}),
      ...(patch.referenceCode !== undefined ? { referenceCode: patch.referenceCode } : {}),
      ...(patch.receivedVia !== undefined ? { receivedVia: patch.receivedVia } : {}),
      ...(patch.projectNameCode !== undefined ? { projectNameCode: patch.projectNameCode } : {}),
      ...(patch.projectTypeCode !== undefined ? { projectTypeCode: patch.projectTypeCode } : {}),
      ...(patch.amount !== undefined
        ? {
            amount: patch.amount,
            // Status is derived from amount vs. amount_paid; the payments trigger only re-derives
            // it when payments change, so apply the same rule when the pledged amount changes.
            status: sql`CASE WHEN ${donations.amountPaid} = 0 THEN 'pending'
                             WHEN ${donations.amountPaid} < ${patch.amount}::numeric THEN 'partially_paid'
                             ELSE 'paid' END::app.payment_status`,
          }
        : {}),
    })
    .where(eq(donations.id, id));
}

/** Sum of allocations to projects, as a decimal string. */
export async function allocatedTotal(ex: Executor, donationId: string): Promise<string> {
  const [row] = await ex
    .select({
      total: sql<string>`COALESCE(sum(${donationAllocations.amount}), 0)::numeric(14,2)::text`,
    })
    .from(donationAllocations)
    .where(eq(donationAllocations.donationId, donationId));
  return row?.total ?? "0.00";
}
