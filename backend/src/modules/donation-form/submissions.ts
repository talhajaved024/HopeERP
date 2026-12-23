import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  donationCreateSchema,
  DONOR_CHOICE_NEEDED,
  SUBMISSION_RETENTION_DAYS,
  type DonationSubmission,
  type Gender,
  type Paginated,
  type PaymentMode,
  type SubmissionAccept,
  type SubmissionListQuery,
  type SubmissionMatch,
  type SubmissionStatus,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { donations, donationSubmissions, donors, projectNames, projectTypes } from "../../db/tables";
import { SYSTEM_ACTOR, withAuditTx, type Actor } from "../../db/tx";
import { decryptField } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { conflict, HttpProblem, notFound, possibleDuplicate, validationFailed } from "../../lib/problem";
import { ownedBy, type RecordScope } from "../access/scope";
import { insertDonation } from "../donations/service";
import { insertProof, proofKind, type PublishedProof } from "../donation-proofs/files";
import { getStorage, isStorageConfigured } from "../../lib/storage";
import { logger } from "../../lib/logger";
import { paymentWithReference } from "./references";
import { readFile, type ProofFile } from "../donation-proofs/service";
import { staffName, visibleName } from "../donor-access/service";
import { openField } from "../donors/contacts";
import { insertDonor, rethrowPhoneTaken } from "../donors/service";
import { isSuperRole } from "../lookups/catalog";

/**
 * Forms donors sent, waiting for staff (owner's decision, 22 Dec 2026). A submission belongs to the
 * staff member whose link it came through, or who added the donor when it was sent from the donor portal:
 * they see it, and what it records is theirs whoever accepts it. One that belongs to nobody is seen by
 * roles that see all records, and what it records belongs to the person who accepts it.
 */
const CURSOR = "donation-submissions";

export interface Reader {
  role: string;
  scope: RecordScope;
}

const s = donationSubmissions;
const columns = {
  row: s,
  projectNameLabel: projectNames.label,
  projectTypeLabel: projectTypes.label,
  owner: staffName(sql`${s.ownerId}`),
  decider: staffName(sql`${s.decidedBy}`),
  recordNo: sql<number | null>`${donations.recordNo}::int`,
  donorId: donors.id,
  donorCode: donors.donorCode,
  donorName: donors.fullName,
};
const select = (ex: Executor) =>
  ex
    .select(columns)
    .from(s)
    .leftJoin(projectNames, eq(projectNames.code, s.projectNameCode))
    .leftJoin(projectTypes, eq(projectTypes.code, s.projectTypeCode))
    .leftJoin(donations, eq(donations.id, s.donationId))
    .leftJoin(donors, eq(donors.id, donations.donorId));
type Row = Awaited<ReturnType<typeof select>>[number];
type SubmissionRow = typeof donationSubmissions.$inferSelect;
type Contacts = Pick<SubmissionRow, "phoneHash" | "emailHash" | "donorId">;

const inScope = (scope: RecordScope) => (scope.all ? undefined : ownedBy(scope, s.ownerId));

/** The registered donors each submission may belong to: the portal account's own, or by phone, else by email. Phone matches come first. */
async function matchesOf(ex: Executor, submissions: Contacts[]): Promise<SubmissionMatch[][]> {
  if (submissions.length === 0) return [];
  const phones = submissions.flatMap((r) => (r.phoneHash ? [r.phoneHash] : []));
  const emails = submissions.flatMap((r) => (r.emailHash ? [r.emailHash] : []));
  const accounts = submissions.flatMap((r) => (r.donorId ? [r.donorId] : []));
  const any = <T>(column: Parameters<typeof inArray>[0], values: T[]) => (values.length > 0 ? inArray(column, values) : undefined);
  const found = await ex
    .select({ donorId: donors.id, donorCode: donors.donorCode, fullName: donors.fullName, phoneHash: donors.phoneHash, emailHash: donors.emailHash })
    .from(donors)
    .where(and(isNull(donors.deletedAt), or(any(donors.phoneHash, phones), any(donors.emailHash, emails), any(donors.id, accounts))))
    .orderBy(donors.donorCode);
  return submissions.map((r) => {
    if (r.donorId) {
      return found.filter((d) => d.donorId === r.donorId).map(({ donorId, donorCode, fullName }): SubmissionMatch => ({ donorId, donorCode, fullName, by: "account" }));
    }
    const by = (kind: "phone" | "email", hash: Buffer | null) =>
      found
        .filter((d) => hash && (kind === "phone" ? d.phoneHash : d.emailHash)?.equals(hash))
        .map(({ donorId, donorCode, fullName }): SubmissionMatch => ({ donorId, donorCode, fullName, by: kind }));
    const byPhone = by("phone", r.phoneHash);
    return [...byPhone, ...by("email", r.emailHash).filter((m) => !byPhone.some((p) => p.donorId === m.donorId))];
  });
}

function toSubmission({ row, ...r }: Row, matches: SubmissionMatch[], superReader: boolean): DonationSubmission {
  return {
    id: row.id,
    status: row.status as SubmissionStatus,
    channel: row.linkId ? "link" : "portal",
    createdAt: toIso(row.createdAt),
    donor: {
      fullName: row.fullName,
      gender: row.gender as Gender | null,
      phone: openField(row.phoneEnc),
      email: openField(row.emailEnc),
      city: row.city,
      country: row.country,
    },
    matches,
    amount: row.amount,
    currency: row.currency,
    purpose: row.purpose,
    beneficiaryName: row.beneficiaryName,
    projectNameCode: row.projectNameCode,
    projectNameLabel: r.projectNameLabel,
    projectTypeCode: row.projectTypeCode,
    projectTypeLabel: r.projectTypeLabel,
    paymentMode: row.paymentMode as PaymentMode,
    payment: { method: row.paymentMethod, amount: row.paymentAmount, paymentDate: row.paymentDate, transactionRef: row.transactionRef },
    proofKind: proofKind(row.proofMime),
    representative: visibleName(r.owner, superReader),
    decidedAt: row.decidedAt ? toIso(row.decidedAt) : null,
    decidedByName: visibleName(r.decider, superReader),
    decisionNote: row.decisionNote,
    recorded:
      row.donationId && r.recordNo !== null && r.donorId && r.donorCode && r.donorName
        ? { donationId: row.donationId, recordNo: r.recordNo, donorId: r.donorId, donorCode: r.donorCode, donorName: r.donorName }
        : null,
  };
}

async function present(rows: Row[], reader: Reader): Promise<DonationSubmission[]> {
  const pending = rows.filter((r) => r.row.status === "pending");
  const matches = await matchesOf(db, pending.map((r) => r.row));
  const superReader = await isSuperRole(reader.role);
  return rows.map((r) => toSubmission(r, matches[pending.indexOf(r)] ?? [], superReader));
}

export async function listSubmissions(query: SubmissionListQuery, reader: Reader): Promise<Paginated<DonationSubmission>> {
  const after = decodeCursor(CURSOR, query.cursor);
  const rows = await select(db)
    .where(
      and(
        query.status === "all" ? undefined : eq(s.status, query.status),
        inScope(reader.scope),
        after ? sql`(${s.createdAt}, ${s.id}) < (${after[0]}::timestamptz, ${after[1]}::uuid)` : undefined,
      ),
    )
    .orderBy(sql`${s.createdAt} DESC, ${s.id} DESC`)
    .limit(query.limit + 1);
  const page = toPage(rows, query.limit, CURSOR, (r) => [r.row.createdAt, r.row.id], (r) => r);
  return { ...page, data: await present(page.data, reader) };
}

export async function getSubmission(id: string, reader: Reader): Promise<DonationSubmission> {
  const rows = await select(db).where(and(eq(s.id, id), inScope(reader.scope))).limit(1);
  const [submission] = await present(rows, reader);
  if (!submission) throw notFound("Submission");
  return submission;
}

export async function readSubmissionProof(id: string, scope: RecordScope): Promise<ProofFile> {
  const [row] = await db.select({ key: s.proofKey, mime: s.proofMime }).from(s).where(and(eq(s.id, id), inScope(scope))).limit(1);
  if (!row) throw notFound("Submission");
  return readFile(row.key, row.mime);
}

/** Locked, so two people cannot decide it at once. Out of scope answers 404, like any other record. */
async function lockPending(tx: Executor, id: string, scope: RecordScope): Promise<SubmissionRow> {
  const [row] = await tx.select().from(s).where(and(eq(s.id, id), inScope(scope))).for("update");
  if (!row) throw notFound("Submission");
  if (row.status !== "pending") throw conflict(`This submission was already ${row.status}`);
  return row;
}

const choiceNeeded = (detail: string) => new HttpProblem({ status: 409, slug: DONOR_CHOICE_NEEDED, title: "Choose the donor", detail });

/**
 * The donor the money is recorded for. Matched again at this moment, not when the form was sent: a donor
 * registered in between is used, never added twice.
 */
async function donorFor(tx: Executor, row: SubmissionRow, ownerId: string, input: SubmissionAccept, actor: Actor & { id: string }): Promise<string> {
  const [matches = []] = await matchesOf(tx, [row]);
  if (row.donorId) {
    if (!matches[0]) throw conflict("The donor who sent this has been removed. Reject it.");
    return matches[0].donorId;
  }
  if (input.donorId) {
    if (!matches.some((m) => m.donorId === input.donorId)) {
      throw validationFailed([{ path: "donorId", message: "This donor has neither the phone number nor the email address of the form" }]);
    }
    return input.donorId;
  }
  const byPhone = matches.filter((m) => m.by === "phone");
  if (byPhone.length > 1) throw choiceNeeded("Several donors have this phone number. Choose the one who sent the form.");
  if (byPhone[0]) return byPhone[0].donorId;
  if (matches[0] && !input.withoutEmail) {
    throw choiceNeeded(`The email address is already on donor ${matches[0].donorCode} (${matches[0].fullName}). Choose that donor, or add a new one without the email address.`);
  }
  if (!row.fullName || !row.phoneEnc) throw conflict("The donor this form was sent for has been removed, and the form has no name. Reject it and ask the donor to send it again.");
  const donor = await insertDonor(
    tx,
    {
      fullName: row.fullName,
      gender: (row.gender as Gender | null) ?? undefined,
      phone: decryptField(row.phoneEnc),
      email: input.withoutEmail ? undefined : (openField(row.emailEnc) ?? undefined),
      city: row.city ?? undefined,
      country: row.country ?? undefined,
    },
    actor,
    ownerId,
  );
  return donor.id;
}

/** Donor (when new), donation, payment and proof are recorded together, or nothing is. */
export async function acceptSubmission(id: string, input: SubmissionAccept, actor: Actor & { id: string }, reader: Reader): Promise<DonationSubmission> {
  await withAuditTx(actor, async (tx) => {
    const row = await lockPending(tx, id, reader.scope);
    // In the reader's scope and nobody's yet: from now on it is theirs (inside a view, the viewed user's).
    const ownerId = row.ownerId ?? reader.scope.userId;
    if (input.warnIfDuplicate) {
      const recordNo = await paymentWithReference(tx, { transactionRef: row.transactionRef, method: row.paymentMethod, amount: row.paymentAmount });
      if (recordNo !== undefined) throw possibleDuplicate(`A payment with the reference number ${row.transactionRef} is already recorded: Record No ${recordNo}.`);
    }
    const donation = donationCreateSchema.parse({
      donorId: await donorFor(tx, row, ownerId, input, actor),
      donationDate: row.paymentDate,
      amount: row.amount,
      currency: row.currency,
      purpose: row.purpose ?? undefined,
      beneficiaryName: row.beneficiaryName ?? undefined,
      projectNameCode: row.projectNameCode ?? undefined,
      projectTypeCode: row.projectTypeCode ?? undefined,
      paymentMode: row.paymentMode,
      payment: { method: row.paymentMethod, amount: row.paymentAmount, paymentDate: row.paymentDate, transactionRef: row.transactionRef },
      warnIfDuplicate: input.warnIfDuplicate,
    });
    // The submission's own id is the donation's Idempotency-Key: one submission, one donation.
    const { id: donationId } = await insertDonation(tx, donation, row.id, actor, ownerId);
    await insertProof(tx, donationId, { key: row.proofKey, mime: row.proofMime as PublishedProof["mime"], bytes: row.proofBytes }, null);
    await tx.update(s).set({ status: "accepted", ownerId, decidedBy: actor.id, decidedAt: sql`now()`, donationId }).where(eq(s.id, id));
  }).catch(rethrowPhoneTaken);
  return getSubmission(id, reader);
}

export async function rejectSubmission(id: string, note: string | undefined, actor: Actor & { id: string }, reader: Reader): Promise<DonationSubmission> {
  await withAuditTx(actor, async (tx) => {
    await lockPending(tx, id, reader.scope);
    await tx.update(s).set({ status: "rejected", decidedBy: actor.id, decidedAt: sql`now()`, decisionNote: note ?? null }).where(eq(s.id, id));
  });
  return getSubmission(id, reader);
}

/** A few at a time, so one run stays short; the rest go with the next run. */
const PURGE_BATCH = 200;

/**
 * Deletes submissions rejected more than 90 days ago, with their proof (owner's rule, 22 Dec 2026). The
 * file goes first: if the store refuses, the row stays and the next run tries again.
 */
export async function purgeRejectedSubmissions(): Promise<{ deleted: number; failed: number }> {
  const rows = await db
    .select({ id: s.id, key: s.proofKey })
    .from(s)
    .where(and(eq(s.status, "rejected"), sql`${s.decidedAt} < now() - make_interval(days => ${SUBMISSION_RETENTION_DAYS})`))
    .limit(PURGE_BATCH);
  if (rows.length === 0 || !isStorageConfigured()) return { deleted: 0, failed: rows.length };
  const gone: string[] = [];
  for (const row of rows) {
    try {
      await getStorage().remove(row.key);
      gone.push(row.id);
    } catch (err) {
      logger.warn({ err }, "could not remove the proof of a rejected submission; trying again later");
    }
  }
  if (gone.length > 0) await withAuditTx(SYSTEM_ACTOR, (tx) => tx.delete(s).where(inArray(s.id, gone)));
  return { deleted: gone.length, failed: rows.length - gone.length };
}
