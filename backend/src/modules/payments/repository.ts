import { and, asc, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import type { PaymentCreate, PaymentListQuery, PaymentUpdate } from "@hope/shared";
import type { Executor } from "../../db/client";
import { donations, donors, payments } from "../../db/tables";
import type { CursorKey } from "../../lib/pagination";
import { donationsInScope, type RecordScope } from "../access/scope";

const paymentColumns = {
  id: payments.id,
  donationId: payments.donationId,
  method: payments.method,
  amount: payments.amount,
  currency: donations.currency,
  paymentDate: payments.paymentDate,
  transactionRef: payments.transactionRef,
  isReversed: payments.isReversed,
  createdAt: payments.createdAt,
  revision: payments.revision,
};

function selectPayments(ex: Executor) {
  return ex
    .select(paymentColumns)
    .from(payments)
    .innerJoin(donations, eq(donations.id, payments.donationId));
}

export type PaymentRow = Awaited<ReturnType<typeof selectPayments>>[number];

export async function insert(
  ex: Executor,
  donationId: string,
  input: PaymentCreate,
  recordedBy: string,
  /** The key of the form that sent it; null for a payment recorded with its donation. */
  idempotencyKey: string | null = null,
): Promise<string> {
  const [row] = await ex
    .insert(payments)
    .values({
      donationId,
      method: input.method,
      amount: input.amount,
      paymentDate: input.paymentDate,
      transactionRef: input.transactionRef ?? null,
      recordedBy,
      idempotencyKey,
    })
    .returning({ id: payments.id });
  if (!row) throw new Error("Payment insert returned no row");
  return row.id;
}

/** Payments of this donation that still count, with the same amount and date. */
export async function sameDetails(ex: Executor, donationId: string, input: Pick<PaymentCreate, "amount" | "paymentDate">): Promise<number> {
  const rows = await ex
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.donationId, donationId),
        eq(payments.isReversed, false),
        eq(payments.paymentDate, input.paymentDate),
        sql`${payments.amount} = ${input.amount}::numeric`,
      ),
    );
  return rows.length;
}

/** What the request that first used an Idempotency-Key recorded, to compare a repeat against. */
export async function findByIdempotencyKey(ex: Executor, key: string) {
  const [row] = await ex
    .select({
      id: payments.id,
      donationId: payments.donationId,
      method: payments.method,
      amount: payments.amount,
      paymentDate: payments.paymentDate,
      transactionRef: payments.transactionRef,
      recordedBy: payments.recordedBy,
    })
    .from(payments)
    .where(eq(payments.idempotencyKey, key))
    .limit(1);
  return row;
}

export async function findById(ex: Executor, id: string): Promise<PaymentRow | undefined> {
  const [row] = await selectPayments(ex).where(eq(payments.id, id)).limit(1);
  return row;
}

export function listByDonation(ex: Executor, donationId: string): Promise<PaymentRow[]> {
  return selectPayments(ex)
    .where(eq(payments.donationId, donationId))
    .orderBy(asc(payments.paymentDate), asc(payments.createdAt));
}

export async function lockById(ex: Executor, id: string) {
  const [row] = await ex
    .select({
      id: payments.id,
      revision: payments.revision,
      donationId: payments.donationId,
      isReversed: payments.isReversed,
      method: payments.method,
      paymentDate: payments.paymentDate,
      transactionRef: payments.transactionRef,
    })
    .from(payments)
    .where(eq(payments.id, id))
    .for("update");
  return row;
}

/** Corrects how a payment was recorded; never its amount, which only a reversal undoes. */
export async function updateDetails(ex: Executor, id: string, patch: PaymentUpdate): Promise<void> {
  await ex
    .update(payments)
    .set({ method: patch.method, paymentDate: patch.paymentDate, transactionRef: patch.transactionRef })
    .where(eq(payments.id, id));
}

/** Payments are never deleted: reversal flips the flag and the trigger re-derives the donation. */
export async function markReversed(ex: Executor, id: string): Promise<void> {
  await ex.update(payments).set({ isReversed: true }).where(eq(payments.id, id));
}

const listColumns = {
  ...paymentColumns,
  donorId: donors.id,
  donorName: donors.fullName,
  donorCode: donors.donorCode,
};

function selectPaymentList(ex: Executor) {
  return ex
    .select(listColumns)
    .from(payments)
    .innerJoin(donations, eq(donations.id, payments.donationId))
    .innerJoin(donors, eq(donors.id, donations.donorId));
}

export type PaymentListRow = Awaited<ReturnType<typeof selectPaymentList>>[number];

export function list(
  ex: Executor,
  query: PaymentListQuery,
  cursor: CursorKey | undefined,
  scope: RecordScope,
): Promise<PaymentListRow[]> {
  // A payment is seen by whoever sees its donation.
  const where: (SQL | undefined)[] = [donationsInScope(scope)];
  if (query.donationId) where.push(eq(payments.donationId, query.donationId));
  if (query.method) where.push(eq(payments.method, query.method));
  if (query.from) where.push(gte(payments.paymentDate, query.from));
  if (query.to) where.push(lte(payments.paymentDate, query.to));
  if (cursor) {
    where.push(
      sql`(${payments.paymentDate}, ${payments.id}) < (${cursor[0]}::date, ${cursor[1]}::uuid)`,
    );
  }
  return selectPaymentList(ex)
    .where(and(...where))
    .orderBy(desc(payments.paymentDate), desc(payments.id))
    .limit(query.limit + 1);
}
