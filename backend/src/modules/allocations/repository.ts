import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { AllocationListQuery } from "@hope/shared";
import type { Executor } from "../../db/client";
import { donationAllocations, donations, donors, projects } from "../../db/tables";
import type { CursorKey } from "../../lib/pagination";
import { donationsInScope, type RecordScope } from "../access/scope";

const allocationColumns = {
  id: donationAllocations.id,
  donationId: donationAllocations.donationId,
  donorId: donations.donorId,
  donorName: donors.fullName,
  donorCode: donors.donorCode,
  projectId: donationAllocations.projectId,
  projectCode: projects.projectCode,
  projectTitle: projects.title,
  amount: donationAllocations.amount,
  currency: donations.currency,
  allocatedAt: donationAllocations.allocatedAt,
};

function selectAllocations(ex: Executor) {
  return ex
    .select(allocationColumns)
    .from(donationAllocations)
    .innerJoin(donations, eq(donations.id, donationAllocations.donationId))
    .innerJoin(donors, eq(donors.id, donations.donorId))
    .innerJoin(projects, eq(projects.id, donationAllocations.projectId));
}

export type AllocationRow = Awaited<ReturnType<typeof selectAllocations>>[number];

export function list(
  ex: Executor,
  query: AllocationListQuery,
  cursor: CursorKey | undefined,
  scope: RecordScope,
): Promise<AllocationRow[]> {
  // An allocation is seen by whoever sees its donation: on a shared project's page, a user who
  // sees only their own records sees only their own donations among its funding sources.
  const where: (SQL | undefined)[] = [donationsInScope(scope)];
  if (query.donationId) where.push(eq(donationAllocations.donationId, query.donationId));
  if (query.projectId) where.push(eq(donationAllocations.projectId, query.projectId));
  if (cursor) {
    where.push(
      sql`(${donationAllocations.allocatedAt}, ${donationAllocations.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`,
    );
  }
  return selectAllocations(ex)
    .where(and(...where))
    .orderBy(desc(donationAllocations.allocatedAt), desc(donationAllocations.id))
    .limit(query.limit + 1);
}

export async function findById(ex: Executor, id: string): Promise<AllocationRow | undefined> {
  const [row] = await selectAllocations(ex).where(eq(donationAllocations.id, id)).limit(1);
  return row;
}

/** Locks the allocation row for the rest of the transaction. */
export async function lockById(ex: Executor, id: string) {
  const [row] = await ex
    .select({
      id: donationAllocations.id,
      donationId: donationAllocations.donationId,
      projectId: donationAllocations.projectId,
      amount: donationAllocations.amount,
    })
    .from(donationAllocations)
    .where(eq(donationAllocations.id, id))
    .for("update");
  return row;
}

export async function insert(
  ex: Executor,
  values: { donationId: string; projectId: string; amount: string; allocatedBy: string },
): Promise<string> {
  const [row] = await ex
    .insert(donationAllocations)
    .values(values)
    .returning({ id: donationAllocations.id });
  if (!row) throw new Error("Allocation insert returned no row");
  return row.id;
}

export async function updateAmount(ex: Executor, id: string, amount: string): Promise<void> {
  await ex.update(donationAllocations).set({ amount }).where(eq(donationAllocations.id, id));
}
