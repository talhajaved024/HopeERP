import { and, desc, eq, sql } from "drizzle-orm";
import { REVIEW_RETENTION_DAYS, type FamilyInReview, type FamilySubmission, type Paginated, type ReviewListQuery, type ReviewStatus, type VendorFamily } from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { familySubmissions, projects, vendors } from "../../db/tables";
import { audit, SYSTEM_ACTOR, withAuditTx, type Actor } from "../../db/tx";
import { decryptField, encryptField } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { conflict, notFound } from "../../lib/problem";
import * as beneficiaries from "../beneficiaries/repository";
import { staffName, visibleName } from "../donor-access/service";
import { getCatalog } from "../lookups/catalog";
import { notify } from "../notifications/events";

/**
 * Families a vendor adds to a project (migration 0067). They count for the project, its report and the
 * dashboard only once approved: the approval creates the beneficiary those read.
 */
const f = familySubmissions;
type FamilyRow = typeof familySubmissions.$inferSelect;
const CURSOR_SCOPE = "family-submissions";
const OWN_LIST_MAX = 200;

const toFamily = (row: FamilyRow): FamilyInReview => ({
  id: row.id,
  projectId: row.projectId,
  headOfFamily: row.headOfFamily,
  familyCount: row.familyCount,
  peopleCount: row.peopleCount,
  contact: row.contactEnc ? decryptField(row.contactEnc) : null,
  notes: row.notes,
  status: row.status as ReviewStatus,
  decisionNote: row.decisionNote,
  decidedAt: row.decidedAt ? toIso(row.decidedAt) : null,
  createdAt: toIso(row.createdAt),
});

/** Never the family's name or contact: the audit log is read by more people than these are for. */
const record = (tx: Executor, action: string, actor: Actor, row: FamilyRow, extra: Record<string, unknown> = {}) =>
  audit(tx, {
    action,
    actorId: actor.id,
    ip: actor.ip,
    tableName: "family_submissions",
    recordId: row.id,
    data: { projectId: row.projectId, vendorId: row.vendorId, familyCount: row.familyCount, peopleCount: row.peopleCount, ...extra },
  });

/** One family per opened form, however often a poor connection sends it. */
export async function addFamily(
  project: { id: string; projectCode: string; title: string },
  vendorId: string,
  input: VendorFamily,
  idempotencyKey: string,
  actor: Actor,
): Promise<{ family: FamilyInReview; replayed: boolean }> {
  return withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .insert(f)
      .values({
        projectId: project.id,
        vendorId,
        idempotencyKey,
        headOfFamily: input.headOfFamily,
        familyCount: input.familyCount,
        peopleCount: input.peopleCount ?? null,
        contactEnc: input.contact ? encryptField(input.contact) : null,
        notes: input.notes ?? null,
      })
      .onConflictDoNothing({ target: f.idempotencyKey })
      .returning();
    if (!row) {
      const [earlier] = await tx.select().from(f).where(and(eq(f.idempotencyKey, idempotencyKey), eq(f.vendorId, vendorId), eq(f.projectId, project.id)));
      if (!earlier) throw conflict("This form was already sent. Open a new one.");
      return { family: toFamily(earlier), replayed: true };
    }
    await record(tx, "FAMILY_SUBMISSION_ADDED", actor, row);
    const [other] = await tx
      .select({ id: f.id })
      .from(f)
      .where(and(eq(f.projectId, project.id), eq(f.status, "pending"), sql`${f.id} <> ${row.id}`, sql`${f.createdAt} > now() - interval '1 hour'`))
      .limit(1);
    if (!other)
      await notify(tx, { kind: "families_submitted", actorId: null, entity: { type: "family_review", id: project.id }, summary: { subject: project.title, code: project.projectCode } });
    return { family: toFamily(row), replayed: false };
  });
}

export async function listOwnFamilies(projectId: string, vendorId: string): Promise<FamilyInReview[]> {
  const rows = await db
    .select()
    .from(f)
    .where(and(eq(f.projectId, projectId), eq(f.vendorId, vendorId)))
    .orderBy(desc(f.createdAt), desc(f.id))
    .limit(OWN_LIST_MAX);
  return rows.map(toFamily);
}

export async function withdrawFamily(id: string, vendorId: string, actor: Actor): Promise<void> {
  await withAuditTx(actor, async (tx) => {
    const [row] = await tx.select().from(f).where(and(eq(f.id, id), eq(f.vendorId, vendorId))).for("update");
    if (!row) throw notFound("Family");
    if (row.status !== "pending") throw conflict("This has already been reviewed");
    await tx.delete(f).where(eq(f.id, id));
    await record(tx, "FAMILY_SUBMISSION_WITHDRAWN", actor, row);
  });
}

// ---------- The decision -------------------------------------------------------

async function lockPending(tx: Executor, id: string): Promise<FamilyRow> {
  const [row] = await tx.select().from(f).where(eq(f.id, id)).for("update");
  if (!row) throw notFound("Family");
  if (row.status !== "pending") throw conflict("This family has already been reviewed");
  return row;
}

export async function approveFamily(id: string, actor: Actor & { id: string }, role: string): Promise<FamilySubmission> {
  await withAuditTx(actor, async (tx) => {
    const row = await lockPending(tx, id);
    const beneficiary = await beneficiaries.insert(tx, row.projectId, {
      headOfFamily: row.headOfFamily,
      familyCount: row.familyCount,
      peopleCount: row.peopleCount,
      contactEnc: row.contactEnc,
      notes: row.notes,
    });
    await tx.update(f).set({ status: "approved", decidedBy: actor.id, decidedAt: sql`now()`, beneficiaryId: beneficiary.id }).where(eq(f.id, id));
    await record(tx, "FAMILY_SUBMISSION_APPROVED", actor, row, { beneficiaryId: beneficiary.id });
  });
  return oneFamily(id, role);
}

export async function rejectFamily(id: string, note: string, actor: Actor & { id: string }, role: string): Promise<FamilySubmission> {
  await withAuditTx(actor, async (tx) => {
    const row = await lockPending(tx, id);
    await tx.update(f).set({ status: "rejected", decidedBy: actor.id, decidedAt: sql`now()`, decisionNote: note }).where(eq(f.id, id));
    await record(tx, "FAMILY_SUBMISSION_REJECTED", actor, row, { note });
  });
  return oneFamily(id, role);
}

// ---------- The reviewers' list ---------------------------------------------------

const reviewQuery = () =>
  db
    .select({
      row: f,
      projectCode: projects.projectCode,
      projectTitle: projects.title,
      vendor: { id: vendors.id, vendorCode: vendors.vendorCode, name: vendors.name },
      decider: staffName(sql`"app"."family_submissions"."decided_by"`),
    })
    .from(f)
    .innerJoin(projects, eq(projects.id, f.projectId))
    .innerJoin(vendors, eq(vendors.id, f.vendorId));
type ReviewRow = Awaited<ReturnType<typeof reviewQuery>>[number];

const isSuper = async (role: string) => (await getCatalog()).roles.get(role)?.isSuper ?? false;
const toSubmission = (r: ReviewRow, superReader: boolean): FamilySubmission => ({
  ...toFamily(r.row),
  projectCode: r.projectCode,
  projectTitle: r.projectTitle,
  vendor: r.vendor,
  decidedByName: visibleName(r.decider, superReader),
});

async function oneFamily(id: string, role: string): Promise<FamilySubmission> {
  const [row] = await reviewQuery().where(eq(f.id, id));
  if (!row) throw notFound("Family");
  return toSubmission(row, await isSuper(role));
}

export async function listFamilies(query: ReviewListQuery, role: string): Promise<Paginated<FamilySubmission>> {
  const cursor = decodeCursor(CURSOR_SCOPE, query.cursor);
  const rows = await reviewQuery()
    .where(
      and(
        query.status === "all" ? undefined : eq(f.status, query.status),
        query.projectId ? eq(f.projectId, query.projectId) : undefined,
        cursor ? sql`(${f.createdAt}, ${f.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(f.createdAt), desc(f.id))
    .limit(query.limit + 1);
  const superReader = await isSuper(role);
  return toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.row.createdAt, r.row.id], (r) => toSubmission(r, superReader));
}

/** Maintenance: refused families are personal data nobody needs any more. */
export async function purgeFamilies(): Promise<{ deleted: number }> {
  const result = await withAuditTx(SYSTEM_ACTOR, (tx) =>
    tx.delete(f).where(and(eq(f.status, "rejected"), sql`${f.decidedAt} < now() - make_interval(days => ${REVIEW_RETENTION_DAYS})`)),
  );
  return { deleted: result.rowCount ?? 0 };
}
