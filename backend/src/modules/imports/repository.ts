import { sql } from "drizzle-orm";
import { IMPORT_COLUMNS, type ImportReport, type ImportResult, type ImportStatus } from "@hope/shared";
import type { Executor } from "../../db/client";
import type { NormalizedRow, RawRow } from "./normalize";
import { emailLookup, phoneLookup, openField } from "../donors/contacts";

/** The staging schema is not part of the generated Drizzle schema: plain parameterised SQL. */
async function rows<T>(ex: Executor, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await ex.execute(query)).rows as T[];
}

/** The raw-cell columns, as quoted identifiers (the names are compile-time constants). */
const RAW_COLUMN_LIST = sql.join(
  IMPORT_COLUMNS.map((c) => sql.identifier(c.key)),
  sql`, `,
);

const CHUNK = 500;
const chunks = <T>(items: T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK));

export interface BatchRow {
  id: string;
  filename: string;
  status: ImportStatus;
  row_count: number;
  report: ImportReport | null;
  result: ImportResult | null;
  error: string | null;
  uploaded_by: string | null;
  created_at: string;
  committed_at: string | null;
}

const BATCH_COLUMNS = sql`id, filename, status, row_count, report, result, error, uploaded_by,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
  to_char(committed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS committed_at`;

export async function insertBatch(ex: Executor, filename: string, rowCount: number, uploadedBy: string): Promise<string> {
  const [row] = await rows<{ id: string }>(
    ex,
    sql`INSERT INTO staging.import_batches (filename, row_count, uploaded_by)
        VALUES (${filename}, ${rowCount}, ${uploadedBy}) RETURNING id`,
  );
  if (!row) throw new Error("Import batch insert returned no row");
  return row.id;
}

/** Step 1: the uploaded cells, untouched, as text. */
export async function insertRawRows(ex: Executor, batchId: string, raw: { rowNo: number; cells: RawRow }[]): Promise<void> {
  for (const chunk of chunks(raw)) {
    const values = chunk.map(
      (r) =>
        sql`(${batchId}, ${r.rowNo}, ${sql.join(
          IMPORT_COLUMNS.map((column) => sql`${r.cells[column.key]}`),
          sql`, `,
        )})`,
    );
    await ex.execute(
      sql`INSERT INTO staging.import_rows (batch_id, row_no, ${RAW_COLUMN_LIST})
          VALUES ${sql.join(values, sql`, `)}`,
    );
  }
}

export async function findBatch(ex: Executor, id: string, lock = false): Promise<BatchRow | undefined> {
  const [row] = await rows<BatchRow>(
    ex,
    sql`SELECT ${BATCH_COLUMNS} FROM staging.import_batches WHERE id = ${id} ${lock ? sql`FOR UPDATE` : sql``}`,
  );
  return row;
}

export function listBatches(ex: Executor, limit: number): Promise<BatchRow[]> {
  return rows<BatchRow>(
    ex,
    sql`SELECT ${BATCH_COLUMNS} FROM staging.import_batches ORDER BY created_at DESC LIMIT ${limit}`,
  );
}

export async function setBatch(
  ex: Executor,
  id: string,
  patch: { status: ImportStatus; report?: ImportReport; result?: ImportResult; error?: string | null; committed?: boolean },
): Promise<void> {
  await ex.execute(
    sql`UPDATE staging.import_batches SET
          status = ${patch.status},
          report = COALESCE(${patch.report ? JSON.stringify(patch.report) : null}::jsonb, report),
          result = COALESCE(${patch.result ? JSON.stringify(patch.result) : null}::jsonb, result),
          error = ${patch.error ?? null},
          committed_at = CASE WHEN ${patch.committed ?? false} THEN now() ELSE committed_at END
        WHERE id = ${id}`,
  );
}

export function rawRows(ex: Executor, batchId: string): Promise<({ row_no: number } & RawRow)[]> {
  return rows(
    ex,
    sql`SELECT row_no, ${sql.join(
      IMPORT_COLUMNS.map((c) => sql`COALESCE(${sql.identifier(c.key)}, '') AS ${sql.identifier(c.key)}`),
      sql`, `,
    )}
        FROM staging.import_rows WHERE batch_id = ${batchId} ORDER BY row_no`,
  );
}

export interface RowVerdict {
  rowNo: number;
  status: "ok" | "rejected";
  reason: string | null;
  donorKey: string | null;
  donorAction: "create" | "merge" | "review" | null;
  matchedDonorId: string | null;
  normalized: NormalizedRow | null;
}

export async function saveVerdicts(ex: Executor, batchId: string, verdicts: RowVerdict[]): Promise<void> {
  for (const chunk of chunks(verdicts)) {
    const values = chunk.map(
      (v) =>
        sql`(${v.rowNo}::int, ${v.status}, ${v.reason}, ${v.donorKey}, ${v.donorAction}, ${v.matchedDonorId}::uuid, ${
          v.normalized ? JSON.stringify(v.normalized) : null
        }::jsonb)`,
    );
    await ex.execute(
      sql`UPDATE staging.import_rows AS r
          SET status = v.status, reason = v.reason, donor_key = v.donor_key, donor_action = v.donor_action,
              matched_donor_id = v.matched_donor_id, normalized = v.normalized
          FROM (VALUES ${sql.join(values, sql`, `)})
               AS v(row_no, status, reason, donor_key, donor_action, matched_donor_id, normalized)
          WHERE r.batch_id = ${batchId} AND r.row_no = v.row_no`,
    );
  }
}

/** Applies a reviewer's decision to every row of that donor. */
export async function resolveDonor(ex: Executor, batchId: string, donorKey: string, donorId: string | null): Promise<void> {
  await ex.execute(
    sql`UPDATE staging.import_rows
        SET donor_action = ${donorId ? "merge" : "create"}, matched_donor_id = ${donorId}::uuid
        WHERE batch_id = ${batchId} AND donor_key = ${donorKey} AND status = 'ok'`,
  );
}

export interface CommitRow {
  row_no: number;
  donor_key: string;
  donor_action: "create" | "merge" | "review";
  matched_donor_id: string | null;
  normalized: NormalizedRow;
}

export function commitRows(ex: Executor, batchId: string): Promise<CommitRow[]> {
  return rows(
    ex,
    sql`SELECT row_no, donor_key, donor_action, matched_donor_id, normalized
        FROM staging.import_rows WHERE batch_id = ${batchId} AND status = 'ok' ORDER BY row_no`,
  );
}

export async function countRejected(ex: Executor, batchId: string): Promise<number> {
  const [row] = await rows<{ n: number }>(
    ex,
    sql`SELECT count(*)::int AS n FROM staging.import_rows WHERE batch_id = ${batchId} AND status = 'rejected'`,
  );
  return row?.n ?? 0;
}

/** The uploaded cells are personal data; once committed (or abandoned) they are not kept. */
export async function deleteRows(ex: Executor, batchId: string): Promise<void> {
  await ex.execute(sql`DELETE FROM staging.import_rows WHERE batch_id = ${batchId}`);
}

// ---------- Matching against existing donors --------------------------

interface DonorMatchRow {
  id: string;
  donor_code: string;
  full_name: string;
  email_enc: Buffer | null;
  similarity: number;
}

export interface DonorMatch extends Omit<DonorMatchRow, "email_enc"> {
  email: string | null;
}

/** Donor emails are encrypted: open them for the review screen (admins only). */
const opened = ({ email_enc, ...row }: DonorMatchRow): DonorMatch => ({ ...row, email: openField(email_enc) });

/** Exact email match through the blind index (donors/contacts.ts). */
export async function donorByEmail(ex: Executor, email: string): Promise<DonorMatch | undefined> {
  const [row] = await rows<DonorMatchRow>(
    ex,
    sql`SELECT id, donor_code, full_name, email_enc, 1::real AS similarity
        FROM app.donors WHERE email_hash = ${emailLookup(email)} AND deleted_at IS NULL LIMIT 1`,
  );
  return row ? opened(row) : undefined;
}

/**
 * The active donors with this phone number: one at most since 16 Dec 2026 (migration 0049), more
 * only for donors that already shared it then.
 */
export async function donorsByPhone(ex: Executor, phone: string): Promise<DonorMatch[]> {
  const found = await rows<DonorMatchRow>(
    ex,
    sql`SELECT id, donor_code, full_name, email_enc, 1::real AS similarity
        FROM app.donors WHERE phone_hash = ${phoneLookup(phone)} AND deleted_at IS NULL ORDER BY donor_code LIMIT 10`,
  );
  return found.map(opened);
}

/** Step 3: names that are nearly the same (pg_trgm similarity above 0.8) go to manual review. */
export async function similarDonors(ex: Executor, fullName: string): Promise<DonorMatch[]> {
  const found = await rows<DonorMatchRow>(
    ex,
    sql`SELECT id, donor_code, full_name, email_enc, similarity(full_name, ${fullName})::real AS similarity
        FROM app.donors
        WHERE deleted_at IS NULL AND full_name % ${fullName} AND similarity(full_name, ${fullName}) > 0.8
        ORDER BY similarity DESC, created_at LIMIT 3`,
  );
  return found.map(opened);
}

export async function activeDonorIds(ex: Executor, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const found = await rows<{ id: string }>(
    ex,
    sql`SELECT id FROM app.donors WHERE deleted_at IS NULL AND id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`,
  );
  return new Set(found.map((row) => row.id));
}

/** Bank references already recorded: importing them again would break the unique rule. */
export async function existingReferences(ex: Executor, refs: { method: string; ref: string }[]): Promise<Set<string>> {
  const taken = new Set<string>();
  for (const chunk of chunks(refs)) {
    const found = await rows<{ method: string; transaction_ref: string }>(
      ex,
      sql`SELECT method::text AS method, transaction_ref FROM app.payments
          WHERE (method::text, transaction_ref) IN (${sql.join(chunk.map((r) => sql`(${r.method}, ${r.ref})`), sql`, `)})`,
    );
    for (const row of found) taken.add(`${row.method}|${row.transaction_ref}`);
  }
  return taken;
}
