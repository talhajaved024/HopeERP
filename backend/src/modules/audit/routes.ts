import { and, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Router, type RequestHandler } from "express";
import { auditListQuerySchema, type AuditEntry, type AuditListQuery, type Paginated } from "@hope/shared";
import { db } from "../../db/client";
import { auditLog, users } from "../../db/tables";
import { toIso } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { unauthorized } from "../../lib/problem";
import { isSuperRole } from "../lookups/catalog";
import { ownedBy, scopeOf, type RecordScope } from "../access/scope";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";

const CURSOR_SCOPE = "audit";
/** The user whose portal a super user was acting in when the change was made. */
const viewed = alias(users, "viewed");

/** Row snapshots can hold ciphertext (TOTP secrets, beneficiary contacts); never send it out. */
const SECRET_KEYS = new Set([
  "password_hash", "totp_secret_enc", "contact_enc", "token_hash", "code_hash",
  "email_enc", "email_hash", "phone_enc", "phone_hash", "token_enc", "request_hash",
]);

function redact(data: unknown): Record<string, unknown> | null {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, SECRET_KEYS.has(key) && value !== null ? "[redacted]" : value]),
  );
}

/**
 * For a role that sees only its own records (migration 0043): history of donors and of money
 * records (donations and what hangs off them) shows only when the record is the reader's, or the
 * reader made the entry. Projects, users, lookups and other shared records show as before.
 */
function ownRecordsOnly(scope: RecordScope): SQL {
  const me = sql`${scope.userId}::uuid`;
  const owned = (column: SQL) => ownedBy(scope, column);
  const viaDonation = (table: SQL) =>
    sql`EXISTS (SELECT 1 FROM ${table} x JOIN app.donations od ON od.id = x.donation_id WHERE x.id = ${auditLog.recordId} AND ${owned(sql`od.created_by`)})`;
  return sql`(${auditLog.tableName} IS NULL
    OR ${auditLog.tableName} NOT IN ('donors', 'donations', 'payments', 'receipts', 'donation_allocations', 'donation_media',
                                       'donation_proofs', 'donation_submissions', 'donation_form_links')
    OR ${auditLog.actorId} = ${me}
    OR ${auditLog.onBehalfOf} = ${me}
    OR (${auditLog.tableName} = 'donors' AND EXISTS (SELECT 1 FROM app.donors od WHERE od.id = ${auditLog.recordId} AND ${owned(sql`od.created_by`)}))
    OR (${auditLog.tableName} = 'donations' AND EXISTS (SELECT 1 FROM app.donations od WHERE od.id = ${auditLog.recordId} AND ${owned(sql`od.created_by`)}))
    OR (${auditLog.tableName} = 'payments' AND ${viaDonation(sql`app.payments`)})
    OR (${auditLog.tableName} = 'receipts' AND ${viaDonation(sql`app.receipts`)})
    OR (${auditLog.tableName} = 'donation_allocations' AND ${viaDonation(sql`app.donation_allocations`)})
    OR (${auditLog.tableName} = 'donation_media' AND ${viaDonation(sql`app.donation_media`)})
    OR (${auditLog.tableName} = 'donation_proofs' AND ${viaDonation(sql`app.donation_proofs`)})
    OR (${auditLog.tableName} = 'donation_submissions' AND EXISTS (SELECT 1 FROM app.donation_submissions s WHERE s.id = ${auditLog.recordId} AND ${owned(sql`s.owner_id`)}))
    OR (${auditLog.tableName} = 'donation_form_links' AND EXISTS (SELECT 1 FROM app.donation_form_links l WHERE l.id = ${auditLog.recordId} AND l.user_id = ${me})))`;
}

const superAccount = (id: SQL) =>
  sql`EXISTS (SELECT 1 FROM app.users su JOIN app.roles r ON r.code = su.role WHERE su.id = ${id} AND r.is_super)`;

/**
 * Read-only: the application role cannot update or delete audit rows (docs/03-database.md §7).
 * Super admins are invisible to everyone else, so for anyone but a super admin the entries a
 * super admin made — and entries about a super admin's own account — are left out.
 */
async function listAudit(query: AuditListQuery, includeSuper: boolean, scope: RecordScope): Promise<Paginated<AuditEntry>> {
  const cursor = decodeCursor(CURSOR_SCOPE, query.cursor);
  const where: SQL[] = [];
  if (!scope.all) where.push(ownRecordsOnly(scope));
  if (!includeSuper) {
    where.push(sql`NOT ${superAccount(sql`${auditLog.actorId}`)}`);
    where.push(sql`NOT (${auditLog.tableName} = 'users' AND ${superAccount(sql`${auditLog.recordId}`)})`);
  }
  if (query.table) where.push(eq(auditLog.tableName, query.table));
  if (query.recordId) where.push(eq(auditLog.recordId, query.recordId));
  if (query.actorId) where.push(eq(auditLog.actorId, query.actorId));
  if (query.action) where.push(eq(auditLog.action, query.action.toUpperCase()));
  // Whole days, in the database's time zone: `to` is inclusive.
  if (query.from) where.push(gte(auditLog.occurredAt, sql`${query.from}::date`));
  if (query.to) where.push(lt(auditLog.occurredAt, sql`${query.to}::date + 1`));
  // The identity column is the append order, so it is the whole sort key.
  if (cursor) where.push(lt(auditLog.id, Number(cursor[1])));

  const rows = await db
    .select({
      id: auditLog.id,
      occurredAt: auditLog.occurredAt,
      actorId: auditLog.actorId,
      actorName: users.fullName,
      onBehalfOfId: auditLog.onBehalfOf,
      onBehalfOfName: viewed.fullName,
      action: auditLog.action,
      tableName: auditLog.tableName,
      recordId: auditLog.recordId,
      oldData: auditLog.oldData,
      newData: auditLog.newData,
      ipAddress: sql<string | null>`host(${auditLog.ipAddress})`,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorId))
    .leftJoin(viewed, eq(viewed.id, auditLog.onBehalfOf))
    .where(and(...where))
    .orderBy(desc(auditLog.id))
    .limit(query.limit + 1);

  return toPage(
    rows,
    query.limit,
    CURSOR_SCOPE,
    (row) => [row.occurredAt, String(row.id)],
    (row): AuditEntry => ({
      ...row,
      occurredAt: toIso(row.occurredAt),
      oldData: redact(row.oldData),
      newData: redact(row.newData),
    }),
  );
}

const list: RequestHandler = async (req, res) => {
  if (!req.user) throw unauthorized();
  const { query } = input<unknown, AuditListQuery>(req);
  res.set("Cache-Control", "private, no-store").json(await listAudit(query, await isSuperRole(req.user.role), await scopeOf(req)));
};

/** Mounted at /v1/admin/audit. */
export const auditRouter = Router();

auditRouter.get("/", authorize("audit:read"), validate({ query: auditListQuerySchema }), list);
