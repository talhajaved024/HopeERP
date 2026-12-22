import { and, asc, eq, sql } from "drizzle-orm";
import { PROOFS_PER_DONATION, type DonationProofList } from "@hope/shared";
import { db } from "../../db/client";
import { donationProofs } from "../../db/tables";
import { withAuditTx, type Actor } from "../../db/tx";
import { toIso } from "../../lib/dates";
import { notFound, unprocessable } from "../../lib/problem";
import { getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import * as donationsRepo from "../donations/repository";
import { discardFiles, insertProof, proofKind, publishProof } from "./files";

const FULL = `A donation can have ${PROOFS_PER_DONATION} payment proofs. Remove one first.`;

/** The proofs of one donation. The caller has checked that the donation is in scope. */
export async function listProofs(donationId: string): Promise<DonationProofList> {
  if (!(await donationsRepo.findById(db, donationId))) throw notFound("Donation");
  const rows = await db.select().from(donationProofs).where(eq(donationProofs.donationId, donationId)).orderBy(asc(donationProofs.createdAt), asc(donationProofs.id));
  return {
    data: rows.map((r) => ({ id: r.id, kind: proofKind(r.mimeType), sentByDonor: r.uploadedBy === null, createdAt: toIso(r.createdAt) })),
  };
}

export async function attachProof(donationId: string, uploadKey: string, actor: Actor & { id: string }): Promise<DonationProofList> {
  if (!(await donationsRepo.findById(db, donationId))) throw notFound("Donation");
  const proof = await publishProof(uploadKey, "key");
  try {
    await withAuditTx(actor, async (tx) => {
      // Locked, so two uploads at once cannot both take the last place.
      await donationsRepo.lockById(tx, donationId);
      const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(donationProofs).where(eq(donationProofs.donationId, donationId));
      if ((row?.n ?? 0) >= PROOFS_PER_DONATION) throw unprocessable("too-many-proofs", "Too many files", FULL, [{ path: "key", message: FULL }]);
      await insertProof(tx, donationId, proof, actor.id);
    });
  } catch (err) {
    await discardFiles([proof.key]);
    throw err;
  }
  await discardFiles([uploadKey]);
  return listProofs(donationId);
}

/** For a file attached to the wrong donation. The audit log keeps who removed it. */
export async function deleteProof(donationId: string, proofId: string, actor: Actor): Promise<void> {
  const [removed] = await withAuditTx(actor, (tx) =>
    tx
      .delete(donationProofs)
      .where(and(eq(donationProofs.id, proofId), eq(donationProofs.donationId, donationId)))
      .returning({ key: donationProofs.storageKey }),
  );
  if (!removed) throw notFound("Payment proof");
  await discardFiles([removed.key]);
}

export interface ProofFile {
  mime: string;
  body: Buffer;
}

export async function readFile(key: string, mime: string): Promise<ProofFile> {
  if (!isStorageConfigured()) throw storageUnavailable();
  return { mime, body: await getStorage().get(key) };
}

export async function readProof(donationId: string, proofId: string): Promise<ProofFile> {
  const [row] = await db
    .select({ key: donationProofs.storageKey, mime: donationProofs.mimeType })
    .from(donationProofs)
    .where(and(eq(donationProofs.id, proofId), eq(donationProofs.donationId, donationId)));
  if (!row) throw notFound("Payment proof");
  return readFile(row.key, row.mime);
}
