import type { Beneficiary, BeneficiaryCreate, BeneficiaryUpdate } from "@hope/shared";
import { and, eq } from "drizzle-orm";
import { db, type Executor } from "../../db/client";
import { familySubmissions } from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { decryptField, encryptField } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { notFound } from "../../lib/problem";
import * as projectsRepo from "../projects/repository";
import * as repo from "./repository";
import type { BeneficiaryRow } from "./repository";

/**
 * Contact details are personal data: encrypted at rest (AES-256-GCM, FIELD_ENCRYPTION_KEY) and
 * decrypted only for callers who may edit projects. Read-only roles see `hasContact` alone.
 */
function toBeneficiary(row: BeneficiaryRow, revealContact: boolean): Beneficiary {
  return {
    id: row.id,
    projectId: row.projectId,
    headOfFamily: row.headOfFamily,
    familyCount: row.familyCount,
    peopleCount: row.peopleCount,
    contact: revealContact && row.contactEnc !== null ? decryptField(row.contactEnc) : null,
    hasContact: row.contactEnc !== null,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
  };
}

const encryptContact = (contact: string | null | undefined) =>
  contact === undefined ? undefined : contact === null ? null : encryptField(contact);

async function assertProject(ex: Executor, projectId: string): Promise<void> {
  if (!(await projectsRepo.findById(ex, projectId))) throw notFound("Project");
}

/** The audit trigger does not cover this table; record who changed what (never the contact). */
function record(tx: Executor, action: string, actor: Actor, row: BeneficiaryRow) {
  return audit(tx, {
    action,
    actorId: actor.id,
    ip: actor.ip,
    tableName: "beneficiaries",
    recordId: row.id,
    data: {
      projectId: row.projectId,
      familyCount: row.familyCount,
      peopleCount: row.peopleCount,
      hasContact: row.contactEnc !== null,
    },
  });
}

export async function listBeneficiaries(
  projectId: string,
  revealContact: boolean,
): Promise<{ data: Beneficiary[] }> {
  await assertProject(db, projectId);
  const rows = await repo.listByProject(db, projectId);
  return { data: rows.map((row) => toBeneficiary(row, revealContact)) };
}

export function createBeneficiary(
  projectId: string,
  input: BeneficiaryCreate,
  actor: Actor,
): Promise<Beneficiary> {
  return withAuditTx(actor, async (tx) => {
    await assertProject(tx, projectId);
    const row = await repo.insert(tx, projectId, {
      headOfFamily: input.headOfFamily,
      familyCount: input.familyCount,
      peopleCount: input.peopleCount,
      contactEnc: encryptContact(input.contact),
      notes: input.notes,
    });
    await record(tx, "BENEFICIARY_CREATED", actor, row);
    return toBeneficiary(row, true);
  });
}

export function updateBeneficiary(
  projectId: string,
  id: string,
  patch: BeneficiaryUpdate,
  actor: Actor,
): Promise<Beneficiary> {
  return withAuditTx(actor, async (tx) => {
    const row = await repo.update(tx, projectId, id, {
      headOfFamily: patch.headOfFamily,
      familyCount: patch.familyCount,
      peopleCount: patch.peopleCount,
      contactEnc: encryptContact(patch.contact),
      notes: patch.notes,
    });
    if (!row) throw notFound("Beneficiary");
    await record(tx, "BENEFICIARY_UPDATED", actor, row);
    return toBeneficiary(row, true);
  });
}

export async function deleteBeneficiary(projectId: string, id: string, actor: Actor): Promise<void> {
  await withAuditTx(actor, async (tx) => {
    // With the vendor's submission it came from (migration 0067), which holds the same personal data.
    await tx.delete(familySubmissions).where(and(eq(familySubmissions.beneficiaryId, id), eq(familySubmissions.projectId, projectId)));
    if (!(await repo.remove(tx, projectId, id))) throw notFound("Beneficiary");
    await audit(tx, {
      action: "BENEFICIARY_DELETED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "beneficiaries",
      recordId: id,
      data: { projectId },
    });
  });
}
