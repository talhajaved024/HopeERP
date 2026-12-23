import { and, desc, eq, ne, sql, type SQL } from "drizzle-orm";
import type { ReceiptListQuery } from "@hope/shared";
import type { Executor, Tx } from "../../db/client";
import {
  donationAllocations,
  donations,
  donors,
  payments,
  projects,
  receipts,
  users,
  paymentMethods,
} from "../../db/tables";
import type { CursorKey } from "../../lib/pagination";
import { openField } from "../donors/contacts";
import { donationsInScope, type RecordScope } from "../access/scope";

const receiptColumns = {
  id: receipts.id,
  receiptNo: receipts.receiptNo,
  donationId: receipts.donationId,
  donorId: donations.donorId,
  donorName: donors.fullName,
  donorCode: donors.donorCode,
  /** Encrypted (donors/contacts.ts); opened by the service for users allowed to see it. */
  donorEmailEnc: donors.emailEnc,
  /** Encrypted like the email; the number WhatsApp receipts go to. */
  donorPhoneEnc: donors.phoneEnc,
  /** Who added the donor: only they (or a role that sees all) see the address. */
  donorCreatedBy: donors.createdBy,
  issuedOn: receipts.issuedOn,
  amount: receipts.amount,
  currency: receipts.currency,
  status: receipts.status,
  voidedReason: receipts.voidedReason,
  storageKey: receipts.storageKey,
  // The row is inserted with an empty hash; the worker fills it in once the PDF is stored.
  pdfReady: sql<boolean>`octet_length(${receipts.sha256}) > 0`,
  whatsappSentAt: receipts.whatsappSentAt,
  whatsappFrom: receipts.whatsappFrom,
  createdAt: receipts.createdAt,
};

function selectReceipts(ex: Executor) {
  return ex
    .select(receiptColumns)
    .from(receipts)
    .innerJoin(donations, eq(donations.id, receipts.donationId))
    .innerJoin(donors, eq(donors.id, donations.donorId));
}

export type ReceiptRow = Awaited<ReturnType<typeof selectReceipts>>[number];

export function list(
  ex: Executor,
  query: ReceiptListQuery,
  cursor: CursorKey | undefined,
  scope: RecordScope,
): Promise<ReceiptRow[]> {
  // A receipt is seen by whoever sees its donation.
  const where: (SQL | undefined)[] = [donationsInScope(scope)];
  if (query.donationId) where.push(eq(receipts.donationId, query.donationId));
  if (query.status) where.push(eq(receipts.status, query.status));
  if (cursor) {
    where.push(
      sql`(${receipts.createdAt}, ${receipts.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`,
    );
  }
  return selectReceipts(ex)
    .where(and(...where))
    .orderBy(desc(receipts.createdAt), desc(receipts.id))
    .limit(query.limit + 1);
}

/** ⌘K: by receipt number or donor name. LIKE wildcards in the term are matched literally. */
export function search(ex: Executor, term: string, limit: number, scope: RecordScope): Promise<ReceiptRow[]> {
  const contains = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return selectReceipts(ex)
    .where(and(sql`(${receipts.receiptNo} ILIKE ${contains} OR ${donors.fullName} ILIKE ${contains})`, donationsInScope(scope)))
    .orderBy(desc(receipts.createdAt), desc(receipts.id))
    .limit(limit);
}

export async function findById(ex: Executor, id: string): Promise<ReceiptRow | undefined> {
  const [row] = await selectReceipts(ex).where(eq(receipts.id, id)).limit(1);
  return row;
}

/** The number of the donation's receipt that is not voided, if it has one. */
export async function activeReceiptNo(ex: Executor, donationId: string): Promise<string | null> {
  const [row] = await ex
    .select({ receiptNo: receipts.receiptNo })
    .from(receipts)
    .where(and(eq(receipts.donationId, donationId), ne(receipts.status, "voided")))
    .limit(1);
  return row?.receiptNo ?? null;
}

/** Locks the receipt row for the rest of the transaction. */
export async function lockById(ex: Executor, id: string) {
  const [row] = await ex
    .select({ id: receipts.id, status: receipts.status })
    .from(receipts)
    .where(eq(receipts.id, id))
    .for("update");
  return row;
}

/**
 * Gap-free number from `app.next_receipt_no()`. Must run in the SAME transaction as the insert
 * so that a rollback also returns the number (docs/03-database.md §4).
 */
export async function nextReceiptNo(tx: Tx): Promise<string> {
  const result = await tx.execute<{ receipt_no: string }>(
    sql`SELECT app.next_receipt_no(current_date) AS receipt_no`,
  );
  const receiptNo = result.rows[0]?.receipt_no;
  if (!receiptNo) throw new Error("next_receipt_no() returned nothing");
  return receiptNo;
}

export async function insert(
  tx: Tx,
  values: {
    receiptNo: string;
    donationId: string;
    amount: string;
    currency: string;
    storageKey: string;
    issuedBy: string;
  },
): Promise<string> {
  const [row] = await tx
    .insert(receipts)
    .values({ ...values, status: "issued", sha256: Buffer.alloc(0) })
    .returning({ id: receipts.id });
  if (!row) throw new Error("Receipt insert returned no row");
  return row.id;
}

export async function attachFile(ex: Executor, id: string, sha256: Buffer): Promise<void> {
  await ex.update(receipts).set({ sha256 }).where(eq(receipts.id, id));
}

/** issued → emailed. A voided receipt is left alone. */
export async function markEmailed(ex: Executor, id: string): Promise<void> {
  await ex
    .update(receipts)
    .set({ status: "emailed" })
    .where(and(eq(receipts.id, id), eq(receipts.status, "issued")));
}

/** Records a send WhatsApp accepted (the status is about email and is left alone). */
export async function markWhatsappSent(ex: Executor, id: string, from: string | null): Promise<string> {
  const [row] = await ex
    .update(receipts)
    .set({ whatsappSentAt: sql`now()`, whatsappFrom: from })
    .where(eq(receipts.id, id))
    .returning({ sentAt: receipts.whatsappSentAt });
  if (!row?.sentAt) throw new Error("Receipt WhatsApp send could not be recorded");
  return row.sentAt;
}

export async function markVoided(ex: Executor, id: string, reason: string): Promise<void> {
  await ex.update(receipts).set({ status: "voided", voidedReason: reason }).where(eq(receipts.id, id));
}

export async function donorEmailForDonation(ex: Executor, donationId: string): Promise<string | null> {
  const [row] = await ex
    .select({ email: donors.emailEnc })
    .from(donations)
    .innerJoin(donors, eq(donors.id, donations.donorId))
    .where(eq(donations.id, donationId))
    .limit(1);
  return openField(row?.email);
}

// ---------- Everything printed on the document ------------------------

export async function documentData(ex: Executor, id: string) {
  const [receipt] = await ex
    .select({
      id: receipts.id,
      receiptNo: receipts.receiptNo,
      donationId: receipts.donationId,
      issuedOn: receipts.issuedOn,
      amount: receipts.amount,
      currency: receipts.currency,
      status: receipts.status,
      voidedReason: receipts.voidedReason,
      storageKey: receipts.storageKey,
      donorName: donors.fullName,
      donorCode: donors.donorCode,
      donorEmailEnc: donors.emailEnc,
      donorPhoneEnc: donors.phoneEnc,
      donorGender: donors.gender,
      donorCity: donors.city,
      donorCountry: donors.country,
      purpose: donations.purpose,
      issuedByName: users.fullName,
      // "Received By" (owner's choice, 16 Dec 2026): the donation's representative, i.e. who
      // recorded it. A super admin's name is shown to nobody, so it is left out.
      representativeName: sql<string | null>`(
        SELECT CASE WHEN ro.is_super THEN NULL ELSE u.full_name END
        FROM app.users u JOIN app.roles ro ON ro.code = u.role
        WHERE u.id = ${donations.createdBy})`,
    })
    .from(receipts)
    .innerJoin(donations, eq(donations.id, receipts.donationId))
    .innerJoin(donors, eq(donors.id, donations.donorId))
    .leftJoin(users, eq(users.id, receipts.issuedBy))
    .where(eq(receipts.id, id))
    .limit(1);
  if (!receipt) return undefined;

  const [[payment], projectRows] = await Promise.all([
    // The most recent payment that still counts.
    ex
      .select({
        method: payments.method,
        // The printed name of the method comes from app.payment_methods.
        methodLabel: paymentMethods.label,
        transactionRef: payments.transactionRef,
        paymentDate: payments.paymentDate,
      })
      .from(payments)
      .innerJoin(paymentMethods, eq(paymentMethods.code, payments.method))
      .where(and(eq(payments.donationId, receipt.donationId), eq(payments.isReversed, false)))
      .orderBy(desc(payments.paymentDate), desc(payments.createdAt))
      .limit(1),
    ex
      .select({
        projectCode: projects.projectCode,
        title: projects.title,
        // Projects store the type's wording, not its code.
        typeLabel: projects.projectType,
        deploymentArea: projects.deploymentArea,
        address: projects.address,
      })
      .from(donationAllocations)
      .innerJoin(projects, eq(projects.id, donationAllocations.projectId))
      .where(eq(donationAllocations.donationId, receipt.donationId))
      .orderBy(projects.projectCode),
  ]);

  const { donorEmailEnc, donorPhoneEnc, ...rest } = receipt;
  return {
    ...rest,
    donorEmail: openField(donorEmailEnc),
    donorPhone: openField(donorPhoneEnc),
    payment: payment ?? null,
    projects: projectRows,
  };
}

export type ReceiptDocumentData = NonNullable<Awaited<ReturnType<typeof documentData>>>;
