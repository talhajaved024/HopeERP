import { asc, eq, sql } from "drizzle-orm";
import type { Executor } from "../../db/client";
import { completionReports, donationAllocations, donations, donors } from "../../db/tables";

const reportColumns = {
  projectId: completionReports.projectId,
  reportNo: completionReports.reportNo,
  summary: completionReports.summary,
  familiesServed: completionReports.familiesServed,
  storageKey: completionReports.storageKey,
  /** The donors' copy: the same report without the names of the donors who funded it. */
  donorStorageKey: completionReports.donorStorageKey,
  // Cleared on every (re)generation; set by the worker once the PDF is stored.
  pdfReady: sql<boolean>`${completionReports.sha256} IS NOT NULL`,
  generatedAt: completionReports.generatedAt,
};

export async function findByProject(ex: Executor, projectId: string) {
  const [row] = await ex
    .select(reportColumns)
    .from(completionReports)
    .where(eq(completionReports.projectId, projectId))
    .limit(1);
  return row;
}

export type ReportRow = NonNullable<Awaited<ReturnType<typeof findByProject>>>;

/** One report per project: generating again replaces the previous one and clears its file hash. */
export async function upsert(
  ex: Executor,
  values: {
    projectId: string;
    reportNo: string;
    summary: string | null;
    familiesServed: number;
    storageKey: string;
    donorStorageKey: string;
    generatedBy: string;
  },
): Promise<void> {
  await ex
    .insert(completionReports)
    .values({ ...values, sha256: null, donorSha256: null })
    .onConflictDoUpdate({
      target: completionReports.projectId,
      set: {
        summary: values.summary,
        familiesServed: values.familiesServed,
        storageKey: values.storageKey,
        sha256: null,
        donorStorageKey: values.donorStorageKey,
        donorSha256: null,
        generatedBy: values.generatedBy,
        generatedAt: sql`now()`,
      },
    });
}

/** Records both stored files: the staff report and the donors' copy. */
export async function attachFile(
  ex: Executor,
  projectId: string,
  files: { sha256: Buffer; donorStorageKey: string; donorSha256: Buffer },
): Promise<void> {
  await ex.update(completionReports).set(files).where(eq(completionReports.projectId, projectId));
}

/** Distinct donors whose donations are allocated to the project. */
export async function donorNames(ex: Executor, projectId: string): Promise<string[]> {
  const rows = await ex
    .selectDistinct({ name: donors.fullName })
    .from(donationAllocations)
    .innerJoin(donations, eq(donations.id, donationAllocations.donationId))
    .innerJoin(donors, eq(donors.id, donations.donorId))
    .where(eq(donationAllocations.projectId, projectId))
    .orderBy(asc(donors.fullName));
  return rows.map((row) => row.name);
}
