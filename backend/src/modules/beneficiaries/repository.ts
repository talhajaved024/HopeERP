import { and, asc, eq } from "drizzle-orm";
import type { Executor } from "../../db/client";
import { beneficiaries } from "../../db/tables";

export type BeneficiaryRow = typeof beneficiaries.$inferSelect;

export function listByProject(ex: Executor, projectId: string): Promise<BeneficiaryRow[]> {
  return ex
    .select()
    .from(beneficiaries)
    .where(eq(beneficiaries.projectId, projectId))
    .orderBy(asc(beneficiaries.createdAt), asc(beneficiaries.id));
}

export interface BeneficiaryValues {
  headOfFamily?: string | null;
  familyCount?: number;
  peopleCount?: number | null;
  /** Already encrypted (AES-256-GCM) by the service; null clears it. */
  contactEnc?: Buffer | null;
  notes?: string | null;
}

export async function insert(
  ex: Executor,
  projectId: string,
  values: BeneficiaryValues,
): Promise<BeneficiaryRow> {
  const [row] = await ex
    .insert(beneficiaries)
    .values({
      projectId,
      headOfFamily: values.headOfFamily ?? null,
      familyCount: values.familyCount ?? 1,
      peopleCount: values.peopleCount ?? null,
      contactEnc: values.contactEnc ?? null,
      notes: values.notes ?? null,
    })
    .returning();
  if (!row) throw new Error("Beneficiary insert returned no row");
  return row;
}

export async function update(
  ex: Executor,
  projectId: string,
  id: string,
  values: BeneficiaryValues,
): Promise<BeneficiaryRow | undefined> {
  const [row] = await ex
    .update(beneficiaries)
    .set({
      ...(values.headOfFamily !== undefined ? { headOfFamily: values.headOfFamily } : {}),
      ...(values.familyCount !== undefined ? { familyCount: values.familyCount } : {}),
      ...(values.peopleCount !== undefined ? { peopleCount: values.peopleCount } : {}),
      ...(values.contactEnc !== undefined ? { contactEnc: values.contactEnc } : {}),
      ...(values.notes !== undefined ? { notes: values.notes } : {}),
    })
    .where(and(eq(beneficiaries.id, id), eq(beneficiaries.projectId, projectId)))
    .returning();
  return row;
}

export async function remove(ex: Executor, projectId: string, id: string): Promise<boolean> {
  const rows = await ex
    .delete(beneficiaries)
    .where(and(eq(beneficiaries.id, id), eq(beneficiaries.projectId, projectId)))
    .returning({ id: beneficiaries.id });
  return rows.length === 1;
}
