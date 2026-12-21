import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { serialSearch, type ProjectCreate, type ProjectListQuery, type ProjectSeries, type ProjectStatus } from "@hope/shared";
import type { Executor } from "../../db/client";
import { beneficiaries, donationAllocations, projects, vendors } from "../../db/tables";
import type { CursorKey } from "../../lib/pagination";

/**
 * Funding figures, computed exactly as the `v_project_funding` view does (docs/03-database.md §5),
 * but per project row (LATERAL), joined as `f`. Joining the view itself made PostgreSQL total the
 * allocations of every project on every page, so a page of 50 cost as much as the whole history
 * (load test, 26 Nov 2026); this way only the projects being shown are totalled, each through
 * `allocations_project_idx`. An aggregate always returns one row, so the join never drops a project.
 */
const fundingView = sql`LATERAL (
  SELECT COALESCE(sum(a.amount), 0) AS allocated,
         ${projects.estimatedCost} - COALESCE(sum(a.amount), 0) AS funding_gap,
         count(DISTINCT d.donor_id) AS donor_count
  FROM app.donation_allocations a
  LEFT JOIN app.donations d ON d.id = a.donation_id
  WHERE a.project_id = ${projects.id}
) AS f`;
const fundingJoin = sql`true`;

const projectColumns = {
  id: projects.id,
  projectCode: projects.projectCode,
  serialSeries: projects.serialSeries,
  serialNo: projects.serialNo,
  serialYear: projects.serialYear,
  projectType: projects.projectType,
  title: projects.title,
  vendorId: projects.vendorId,
  vendorCode: vendors.vendorCode,
  vendorName: vendors.name,
  representative: projects.representative,
  deploymentArea: projects.deploymentArea,
  address: projects.address,
  mapsUrl: projects.mapsUrl,
  latitude: projects.latitude,
  longitude: projects.longitude,
  estimatedCost: projects.estimatedCost,
  currency: projects.currency,
  status: projects.status,
  progressPct: projects.progressPct,
  startDate: projects.startDate,
  completionDate: projects.completionDate,
  completionNote: projects.completionNote,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
  revision: projects.revision,
  allocated: sql<string>`f.allocated::numeric(14,2)::text`,
  fundingGap: sql<string | null>`f.funding_gap::numeric(14,2)::text`,
  donorCount: sql<number>`f.donor_count::int`,
};

function selectProjects(ex: Executor) {
  return ex.select(projectColumns).from(projects).leftJoin(vendors, eq(vendors.id, projects.vendorId)).innerJoin(fundingView, fundingJoin);
}

export type ProjectRow = Awaited<ReturnType<typeof selectProjects>>[number];

/** Escapes LIKE wildcards so user input is matched literally. */
function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function list(
  ex: Executor,
  query: ProjectListQuery,
  cursor: CursorKey | undefined,
): Promise<ProjectRow[]> {
  const where: SQL[] = [];
  if (query.status) where.push(eq(projects.status, query.status));
  if (query.area) where.push(sql`lower(${projects.deploymentArea}) = lower(${query.area})`);
  if (query.type) where.push(sql`lower(${projects.projectType}) = lower(${query.type})`);
  if (query.title) where.push(sql`lower(${projects.title}) = lower(${query.title})`);
  if (query.open) where.push(sql`${projects.status} NOT IN ('completed', 'cancelled')`);
  if (query.search) {
    const contains = `%${likeLiteral(query.search)}%`;
    const prefix = `${likeLiteral(query.search)}%`;
    // An older receipt can show an earlier donor count: series and number still find the project.
    const serial = serialSearch(query.search);
    const bySerial = serial?.numbers.length
      ? sql` OR (${projects.serialSeries} = ${serial.series} AND ${inArray(projects.serialNo, serial.numbers)})`
      : sql``;
    where.push(sql`(${projects.title} ILIKE ${contains} OR ${projects.projectCode} ILIKE ${prefix}${bySerial})`);
  }
  if (cursor) {
    where.push(
      sql`(${projects.createdAt}, ${projects.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`,
    );
  }
  return selectProjects(ex)
    .where(and(...where))
    .orderBy(desc(projects.createdAt), desc(projects.id))
    .limit(query.limit + 1);
}

export async function findById(ex: Executor, id: string): Promise<ProjectRow | undefined> {
  const [row] = await selectProjects(ex).where(eq(projects.id, id)).limit(1);
  return row;
}

/** Locks the project row for the rest of the transaction. */
export async function lockById(ex: Executor, id: string) {
  const [row] = await ex
    .select({
      id: projects.id,
      revision: projects.revision,
      title: projects.title,
      projectType: projects.projectType,
      vendorId: projects.vendorId,
      projectCode: projects.projectCode,
      serialSeries: projects.serialSeries,
      status: projects.status,
      currency: projects.currency,
      estimatedCost: projects.estimatedCost,
      latitude: projects.latitude,
      longitude: projects.longitude,
      startDate: projects.startDate,
      completionDate: projects.completionDate,
    })
    .from(projects)
    .where(eq(projects.id, id))
    .for("update");
  return row;
}

/** numeric(9,6) — stored from a validated JS number. */
const coordinate = (value: number | null | undefined) =>
  value === null || value === undefined ? null : value.toFixed(6);

const today = sql<string>`current_date`;

/** Its place in a serial series, when its type has one. */
export interface ProjectSerial {
  series: ProjectSeries;
  no: number;
  year: number;
}

export async function insert(ex: Executor, input: ProjectCreate, createdBy: string, serial: ProjectSerial | null): Promise<string> {
  const completed = input.status === "completed";
  const [row] = await ex
    .insert(projects)
    .values({
      // No donors yet: 00. The database raises it as donors are attached (migration 0057).
      projectCode: serial ? sql`app.project_serial(${serial.series}, 0, ${serial.no}::int, ${serial.year}::int)` : sql`app.next_project_code()`,
      serialSeries: serial?.series ?? null,
      serialNo: serial?.no ?? null,
      serialYear: serial?.year ?? null,
      projectType: input.projectType ?? null,
      title: input.title,
      vendorId: input.vendorId ?? null,
      representative: input.representative ?? null,
      deploymentArea: input.deploymentArea ?? null,
      address: input.address ?? null,
      mapsUrl: input.mapsUrl ?? null,
      latitude: coordinate(input.latitude),
      longitude: coordinate(input.longitude),
      estimatedCost: input.estimatedCost ?? null,
      currency: input.currency,
      status: input.status,
      progressPct: input.progressPct ?? (completed ? 100 : 0),
      startDate: input.startDate ?? null,
      // The database requires a completion date on completed projects; default to today.
      completionDate: input.completionDate ?? (completed ? today : null),
      createdBy,
    })
    .returning({ id: projects.id });
  if (!row) throw new Error("Project insert returned no row");
  return row.id;
}

export interface ProjectPatch {
  title?: string;
  projectType?: string | null;
  vendorId?: string | null;
  representative?: string | null;
  deploymentArea?: string | null;
  address?: string | null;
  mapsUrl?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  estimatedCost?: string | null;
  currency?: string;
  status?: ProjectStatus;
  progressPct?: number;
  startDate?: string | null;
  completionDate?: string | null;
  /** Set by the service when a project becomes completed without an explicit date. */
  completeToday?: boolean;
  /** Set by the service: the reason for completing below the estimate, or null to clear it. */
  completionNote?: string | null;
}

export async function update(ex: Executor, id: string, patch: ProjectPatch): Promise<void> {
  await ex
    .update(projects)
    .set({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.projectType !== undefined ? { projectType: patch.projectType } : {}),
      ...(patch.vendorId !== undefined ? { vendorId: patch.vendorId } : {}),
      ...(patch.representative !== undefined ? { representative: patch.representative } : {}),
      ...(patch.deploymentArea !== undefined ? { deploymentArea: patch.deploymentArea } : {}),
      ...(patch.address !== undefined ? { address: patch.address } : {}),
      ...(patch.mapsUrl !== undefined ? { mapsUrl: patch.mapsUrl } : {}),
      ...(patch.latitude !== undefined ? { latitude: coordinate(patch.latitude) } : {}),
      ...(patch.longitude !== undefined ? { longitude: coordinate(patch.longitude) } : {}),
      ...(patch.estimatedCost !== undefined ? { estimatedCost: patch.estimatedCost } : {}),
      ...(patch.currency !== undefined ? { currency: patch.currency } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.progressPct !== undefined ? { progressPct: patch.progressPct } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.completionNote !== undefined ? { completionNote: patch.completionNote } : {}),
      ...(patch.completeToday
        ? { completionDate: today }
        : patch.completionDate !== undefined
          ? { completionDate: patch.completionDate }
          : {}),
    })
    .where(eq(projects.id, id));
}

export async function hasAllocations(ex: Executor, projectId: string): Promise<boolean> {
  const [row] = await ex
    .select({ id: donationAllocations.id })
    .from(donationAllocations)
    .where(eq(donationAllocations.projectId, projectId))
    .limit(1);
  return row !== undefined;
}

/** Sum of the allocations to a project, read inside the caller's transaction. */
export async function allocatedTotal(ex: Executor, projectId: string): Promise<string> {
  const [row] = await ex
    .select({ total: sql<string>`COALESCE(sum(${donationAllocations.amount}), 0)::numeric(14,2)::text` })
    .from(donationAllocations)
    .where(eq(donationAllocations.projectId, projectId));
  return row?.total ?? "0.00";
}

/**
 * How much of the allocated money has been received. An allocation is made from a donation's
 * pledged amount; it counts here in the proportion that donation has been paid (a donation paid
 * 40 % contributes 40 % of each of its allocations).
 */
export async function allocatedReceived(ex: Executor, projectId: string): Promise<string> {
  const result = await ex.execute<{ total: string }>(sql`
    SELECT COALESCE(sum(a.amount * d.amount_paid / d.amount), 0)::numeric(14,2)::text AS total
    FROM app.donation_allocations a
    JOIN app.donations d ON d.id = a.donation_id
    WHERE a.project_id = ${projectId}::uuid`);
  return result.rows[0]?.total ?? "0.00";
}

export async function familiesServed(ex: Executor, projectId: string): Promise<number> {
  const [row] = await ex
    .select({ total: sql<number>`COALESCE(sum(${beneficiaries.familyCount}), 0)::int` })
    .from(beneficiaries)
    .where(eq(beneficiaries.projectId, projectId));
  return row?.total ?? 0;
}
