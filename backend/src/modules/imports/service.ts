import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import Decimal from "decimal.js";
import {
  IMPORT_COLUMNS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  type ImportBatch,
  type ImportCommit,
  type ImportQueued,
  type ImportReport,
  type ImportResult,
  type ImportReview,
} from "@hope/shared";
import { db } from "../../db/client";
import { donations, donors, payments } from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { notify } from "../notifications/events";
import { enqueue } from "../../jobs/queue";
import { CsvError, parseCsv } from "../../lib/csv";
import { logger } from "../../lib/logger";
import { conflict, findPgError, notFound, validationFailed } from "../../lib/problem";
import { getCatalog } from "../lookups/catalog";
import { sealContacts, phoneLookup } from "../donors/contacts";
import { analyseRow, mapHeaders, type RawRow } from "./normalize";
import * as repo from "./repository";
import type { BatchRow, CommitRow, RowVerdict } from "./repository";

export type ImportJob = { kind: "analyse" | "commit"; importId: string; actorId: string; onBehalfOf?: string | null };

const REJECTED_SAMPLE = 200;
const WRITE_CHUNK = 500;

function toBatch(row: BatchRow): ImportBatch {
  return {
    id: row.id,
    filename: row.filename,
    status: row.status,
    rowCount: row.row_count,
    report: row.report,
    result: row.result,
    error: row.error,
    createdAt: row.created_at,
    committedAt: row.committed_at,
  };
}

const fileProblem = (message: string) => validationFailed([{ path: "file", message }], "The file cannot be imported");

/**
 * Step 1 (docs/03-database.md §9): read the CSV and hold every row in `staging`, as text,
 * exactly as uploaded. Nothing touches the real tables until an administrator has seen the
 * dry-run report and commits.
 */
export async function uploadSpreadsheet(
  csv: string,
  filename: string,
  actor: Actor & { id: string },
): Promise<ImportQueued> {
  if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) throw fileProblem("The file is larger than 5 MB");
  let table: string[][];
  try {
    table = parseCsv(csv);
  } catch (err) {
    if (err instanceof CsvError) throw fileProblem(err.message);
    throw err;
  }
  const [headers, ...lines] = table;
  if (!headers || lines.length === 0) throw fileProblem("The file has no data rows");
  if (lines.length > IMPORT_MAX_ROWS) {
    throw fileProblem(`The file has ${lines.length} rows; the limit is ${IMPORT_MAX_ROWS}. Split it into parts.`);
  }
  const { columns, missing } = mapHeaders(headers);
  if (missing.length > 0) throw fileProblem(`Missing column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`);

  const raw = lines.map((cells, index) => {
    const row = Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, ""])) as RawRow;
    columns.forEach((column, position) => {
      if (column) row[column] = cells[position] ?? "";
    });
    // +2: spreadsheet row numbers start at 1 and the header is row 1.
    return { rowNo: index + 2, cells: row };
  });

  const importId = await withAuditTx(actor, async (tx) => {
    const id = await repo.insertBatch(tx, filename, raw.length, actor.id);
    await repo.insertRawRows(tx, id, raw);
    await audit(tx, { action: "IMPORT_UPLOADED", actorId: actor.id, ip: actor.ip, data: { importId: id, filename, rows: raw.length } });
    return id;
  });
  const jobId = await enqueue<ImportJob>("imports", { kind: "analyse", importId, actorId: actor.id }, { ownerId: actor.id });
  return { importId, jobId };
}

export async function getImport(id: string): Promise<ImportBatch> {
  const row = await repo.findBatch(db, id);
  if (!row) throw notFound("Import");
  return toBatch(row);
}

export async function listImports(): Promise<{ data: ImportBatch[] }> {
  // The list is for picking a batch; the full reports are fetched one at a time.
  return { data: (await repo.listBatches(db, 20)).map((row) => ({ ...toBatch(row), report: null })) };
}

/**
 * Steps 2–4: normalise every row, reject what cannot be read, group rows into donors, match the
 * donors against existing ones (exact email, then phone → merge; similar name → manual review) and store
 * the dry-run report. Still nothing is written outside `staging`.
 */
export async function analyseImport(importId: string): Promise<{ importId: string; status: string }> {
  const batch = await repo.findBatch(db, importId);
  if (!batch) throw new Error(`Import ${importId} not found`);
  if (batch.status !== "uploaded" && batch.status !== "analysing") return { importId, status: batch.status };
  await repo.setBatch(db, importId, { status: "analysing" });

  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = await repo.rawRows(db, importId);
    const { paymentMethods } = await getCatalog();
    const verdicts: RowVerdict[] = [];
    const groups = new Map<string, { name: string; email: string | null; phone: string | null; verdicts: RowVerdict[] }>();
    let warnings = 0;

    for (const { row_no: rowNo, ...cells } of raw) {
      const analysis = analyseRow(cells, today, paymentMethods);
      const verdict: RowVerdict = analysis.ok
        ? { rowNo, status: "ok", reason: null, donorKey: analysis.donorKey, donorAction: "create", matchedDonorId: null, normalized: analysis.row }
        : { rowNo, status: "rejected", reason: analysis.reason, donorKey: null, donorAction: null, matchedDonorId: null, normalized: null };
      verdicts.push(verdict);
      if (analysis.ok) {
        warnings += analysis.warnings;
        const group = groups.get(analysis.donorKey) ?? {
          name: analysis.row.donor.fullName,
          email: analysis.row.donor.email,
          phone: analysis.row.donor.phone,
          verdicts: [],
        };
        group.verdicts.push(verdict);
        groups.set(analysis.donorKey, group);
      }
    }

    // A bank reference may be used once per payment method: in the file and against the database.
    const reject = (verdict: RowVerdict, reason: string) => {
      Object.assign(verdict, { status: "rejected", reason, donorKey: null, donorAction: null, normalized: null });
    };
    const withRef = verdicts.filter((v) => v.normalized?.payment?.transactionRef);
    const refOf = (v: RowVerdict) => `${v.normalized!.payment!.method}|${v.normalized!.payment!.transactionRef}`;
    const taken = await repo.existingReferences(
      db,
      withRef.map((v) => ({ method: v.normalized!.payment!.method, ref: v.normalized!.payment!.transactionRef! })),
    );
    const seen = new Set<string>();
    for (const verdict of withRef) {
      const key = refOf(verdict);
      if (taken.has(key)) reject(verdict, "A payment with this method and transaction reference is already recorded");
      else if (seen.has(key)) reject(verdict, "The same transaction reference appears earlier in this file");
      seen.add(key);
    }

    const reviews: ImportReview[] = [];
    let donorsToCreate = 0;
    let donorsToMerge = 0;
    /** Phone numbers of the new donors so far: one donor per number, in the file as in the database. */
    const newPhones = new Map<string, string>();
    for (const [key, group] of groups) {
      const live = group.verdicts.filter((v) => v.status === "ok");
      if (live.length === 0) continue;
      const byEmail = group.email ? await repo.donorByEmail(db, group.email) : undefined;
      const byPhone = !byEmail && group.phone ? await repo.donorsByPhone(db, group.phone) : [];
      if (byPhone.length > 1) {
        // Donors that shared the number before the rule began: which one is meant is for staff to say.
        const codes = byPhone.map((d) => d.donor_code).join(", ");
        for (const verdict of live) reject(verdict, `The phone number is on more than one donor (${codes}): record these donations in the portal`);
        continue;
      }
      const existing = byEmail ?? byPhone[0];
      if (existing) {
        for (const verdict of live) Object.assign(verdict, { donorAction: "merge", matchedDonorId: existing.id });
        donorsToMerge += 1;
        continue;
      }
      const phoneKey = group.phone ? phoneLookup(group.phone).toString("hex") : null;
      if (phoneKey && newPhones.has(phoneKey)) {
        for (const verdict of live) {
          reject(verdict, `The phone number is also given for ${newPhones.get(phoneKey)} earlier in this file: one donor per phone number`);
        }
        continue;
      }
      if (phoneKey) newPhones.set(phoneKey, group.name);
      const similar = await repo.similarDonors(db, group.name);
      if (similar.length === 0) {
        donorsToCreate += 1;
        continue;
      }
      for (const verdict of live) verdict.donorAction = "review";
      reviews.push({
        key,
        name: group.name,
        email: group.email,
        rows: live.length,
        candidates: similar.map((d) => ({
          id: d.id,
          donorCode: d.donor_code,
          fullName: d.full_name,
          email: d.email,
          similarity: Math.round(d.similarity * 100) / 100,
        })),
      });
    }

    const ok = verdicts.filter((v) => v.status === "ok");
    const rejected = verdicts.filter((v) => v.status === "rejected");
    const totals = new Map<string, { pledged: Decimal; paid: Decimal }>();
    for (const verdict of ok) {
      const { donation, payment } = verdict.normalized!;
      const total = totals.get(donation.currency) ?? { pledged: new Decimal(0), paid: new Decimal(0) };
      total.pledged = total.pledged.plus(donation.amount);
      if (payment) total.paid = total.paid.plus(payment.amount);
      totals.set(donation.currency, total);
    }
    const nameOf = new Map(raw.map((r) => [r.row_no, r.donor_name.trim() || null]));
    const report: ImportReport = {
      rows: verdicts.length,
      valid: ok.length,
      rejected: rejected.length,
      donorsToCreate,
      donorsToMerge,
      donorsToReview: reviews.length,
      donations: ok.length,
      payments: ok.filter((v) => v.normalized!.payment).length,
      totals: [...totals].map(([currency, t]) => ({ currency, pledged: t.pledged.toFixed(2), paid: t.paid.toFixed(2) })),
      warnings,
      rejectedRows: rejected
        .slice(0, REJECTED_SAMPLE)
        .map((v) => ({ rowNo: v.rowNo, donorName: nameOf.get(v.rowNo) ?? null, reason: v.reason ?? "Rejected" })),
      reviews,
    };

    await db.transaction(async (tx) => {
      await repo.saveVerdicts(tx, importId, verdicts);
      await repo.setBatch(tx, importId, { status: "ready", report });
    });
    return { importId, status: "ready" };
  } catch (err) {
    logger.error({ err, importId }, "import analysis failed");
    await repo.setBatch(db, importId, { status: "failed", error: "The file could not be analysed. Nothing was imported." });
    return { importId, status: "failed" };
  }
}

/**
 * The administrator has read the dry-run report. Every "review" donor needs a decision — use
 * one of the existing donors offered, or create a new one — before the commit is queued.
 */
export async function requestCommit(
  importId: string,
  input: ImportCommit,
  actor: Actor & { id: string },
): Promise<ImportQueued> {
  await withAuditTx(actor, async (tx) => {
    const batch = await repo.findBatch(tx, importId, true);
    if (!batch) throw notFound("Import");
    if (batch.status !== "ready" || !batch.report) {
      throw conflict(
        batch.status === "committed" ? "This import has already been committed" : "This import is not ready to commit",
      );
    }
    if (batch.report.valid === 0) throw conflict("There are no valid rows to import");

    const decisions = new Map(input.resolutions.map((r) => [r.key, r.donorId]));
    const errors = batch.report.reviews.flatMap((review, index) => {
      if (!decisions.has(review.key)) {
        return [{ path: `resolutions.${index}`, message: `Decide what to do with "${review.name}"` }];
      }
      const donorId = decisions.get(review.key) ?? null;
      return donorId !== null && !review.candidates.some((c) => c.id === donorId)
        ? [{ path: `resolutions.${index}`, message: `"${review.name}": that donor was not one of the suggested matches` }]
        : [];
    });
    if (errors.length > 0) throw validationFailed(errors, "Some possible duplicates still need a decision");

    for (const review of batch.report.reviews) {
      await repo.resolveDonor(tx, importId, review.key, decisions.get(review.key) ?? null);
    }
    await repo.setBatch(tx, importId, { status: "committing" });
  });
  const jobId = await enqueue<ImportJob>("imports", { kind: "commit", importId, actorId: actor.id, onBehalfOf: actor.onBehalfOf ?? null }, { ownerId: actor.id });
  return { importId, jobId };
}

async function writeImport(importId: string, actorId: string, onBehalfOf: string | null): Promise<ImportResult> {
  return withAuditTx({ id: actorId, ip: null, onBehalfOf }, async (tx) => {
    // Every row the audit trigger writes in this transaction is tagged IMPORT (migration 0004).
    await tx.execute(sql`SELECT set_config('app.audit_action', 'IMPORT', true)`);
    // The new donors and donations belong to whoever's portal the import was made in: the viewed
    // user inside a super admin's view, otherwise the person importing (migration 0043).
    const ownerId = onBehalfOf ?? actorId;
    const batch = await repo.findBatch(tx, importId, true);
    if (!batch || batch.status !== "committing") throw new Error("Import is not in the committing state");

    const rows = await repo.commitRows(tx, importId);
    if (rows.some((row) => row.donor_action === "review")) throw new Error("Unresolved donor reviews");
    const mergeIds = [...new Set(rows.flatMap((row) => (row.donor_action === "merge" && row.matched_donor_id ? [row.matched_donor_id] : [])))];
    const active = await repo.activeDonorIds(tx, mergeIds);
    if (active.size !== mergeIds.length) {
      throw new ImportAborted("A donor chosen as a match has been removed since the report was made. Upload the file again.");
    }

    // One new donor per key, however many of its rows there are.
    const firstOfNewDonor = new Map<string, CommitRow>();
    for (const row of rows) if (row.donor_action === "create" && !firstOfNewDonor.has(row.donor_key)) firstOfNewDonor.set(row.donor_key, row);
    const donorIdOf = new Map<string, string>();
    const newDonors = [...firstOfNewDonor].map(([key, row]) => {
      const id = randomUUID();
      donorIdOf.set(key, id);
      const { email, phone, ...donor } = row.normalized.donor;
      // Contact details are stored encrypted only (donors/contacts.ts).
      return { id, donorCode: sql<string>`app.next_donor_code()`, ...donor, ...sealContacts({ email, phone }), createdBy: ownerId };
    });
    for (let i = 0; i < newDonors.length; i += WRITE_CHUNK) await tx.insert(donors).values(newDonors.slice(i, i + WRITE_CHUNK));

    const donationRows = rows.map((row) => {
      const donorId = row.donor_action === "merge" ? row.matched_donor_id : donorIdOf.get(row.donor_key);
      if (!donorId) throw new Error(`Row ${row.row_no} has no donor`);
      return { id: randomUUID(), donorId, row };
    });
    for (let i = 0; i < donationRows.length; i += WRITE_CHUNK) {
      await tx.insert(donations).values(
        donationRows.slice(i, i + WRITE_CHUNK).map(({ id, donorId, row }) => ({
          id,
          donorId,
          ...row.normalized.donation,
          // amount_paid and status are derived by the payments trigger.
          amountPaid: "0",
          createdBy: ownerId,
        })),
      );
    }
    const paymentRows = donationRows.flatMap(({ id, row }) =>
      row.normalized.payment ? [{ donationId: id, ...row.normalized.payment, recordedBy: actorId }] : [],
    );
    for (let i = 0; i < paymentRows.length; i += WRITE_CHUNK) await tx.insert(payments).values(paymentRows.slice(i, i + WRITE_CHUNK));

    const result: ImportResult = {
      donorsCreated: newDonors.length,
      donorsMerged: mergeIds.length,
      donations: donationRows.length,
      payments: paymentRows.length,
      rowsSkipped: await repo.countRejected(tx, importId),
    };
    await repo.setBatch(tx, importId, { status: "committed", result, committed: true });
    await repo.deleteRows(tx, importId);
    await audit(tx, { action: "IMPORT_COMMITTED", actorId, ip: null, data: { importId, filename: batch.filename, ...result } });
    // One notification for the whole file, however many rows it had.
    await notify(tx, {
      kind: "import_committed",
      actorId,
      entity: { type: "import", id: importId },
      summary: { subject: batch.filename, counts: { donors: result.donorsCreated, donations: result.donations, payments: result.payments } },
    });
    return result;
  });
}

/** A failure the administrator can act on; its message is safe to show. */
class ImportAborted extends Error {}

/** Step 5: everything in ONE transaction — all rows are imported, or none are. */
export async function commitImport(importId: string, actorId: string, onBehalfOf: string | null = null): Promise<{ importId: string; status: string }> {
  const batch = await repo.findBatch(db, importId);
  if (!batch) throw new Error(`Import ${importId} not found`);
  if (batch.status !== "committing") return { importId, status: batch.status };
  try {
    await writeImport(importId, actorId, onBehalfOf);
    return { importId, status: "committed" };
  } catch (err) {
    logger.error({ err, importId }, "import commit failed; nothing was written");
    const duplicateRef = findPgError(err)?.constraint === "payments_txref_active_uq";
    await repo.setBatch(db, importId, {
      status: "failed",
      error:
        err instanceof ImportAborted
          ? err.message
          : duplicateRef
            ? "A transaction reference in the file was recorded by someone else in the meantime. Nothing was imported; upload the file again."
            : "The import could not be committed. Nothing was imported.",
    });
    return { importId, status: "failed" };
  }
}
