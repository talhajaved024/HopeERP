import { randomUUID } from "node:crypto";
import { IMAGE_MAX_EDGE, PROOF_MAX_BYTES, type ImagePresigned, type ProofKind, type ProofPresign } from "@hope/shared";
import type { Executor } from "../../db/client";
import { donationProofs } from "../../db/tables";
import { logger } from "../../lib/logger";
import { HttpProblem, validationFailed } from "../../lib/problem";
import { ensureStorageReady, getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import { scanFile, type ScanResult } from "../../lib/virus-scan";
import { encodeVariants, sniff } from "../images/service";

/**
 * Payment proofs: a donor's bank slip or screenshot, as an image or a PDF. The browser uploads to
 * quarantine; saving checks what the bytes really are and publishes the file under `proofs/`. Images
 * are re-encoded. A PDF is scanned for viruses and kept as sent, so it is only ever served by the API to signed-in staff who may see
 * the donation, as `application/pdf`, never through a public link.
 */
const UPLOAD_URL_SECONDS = 5 * 60;

export interface PublishedProof {
  key: string;
  mime: "image/webp" | "application/pdf";
  bytes: number;
}

export const proofKind = (mime: string): ProofKind => (mime === "application/pdf" ? "pdf" : "image");

/** `folder`: "staff", or the donation form link the upload came through. */
export async function presignProof(folder: string, input: Pick<ProofPresign, "mimeType" | "bytes">): Promise<ImagePresigned> {
  if (!isStorageConfigured()) throw storageUnavailable();
  await ensureStorageReady();
  const key = `quarantine/proofs/${folder}/${randomUUID()}`;
  return { uploadUrl: await getStorage().presignedPutUrl(key, input.mimeType, input.bytes, UPLOAD_URL_SECONDS), key };
}

/** Things a bank slip never contains: scripts, programs to start, files inside the file. The virus scan comes after. */
const PDF_ACTIVE = /\/(?:JavaScript|JS|Launch|EmbeddedFile)\b/;

function checkPdf(file: Buffer): string | null {
  const text = file.toString("latin1");
  if (!text.slice(-2048).includes("%%EOF")) return "The PDF is not complete. Download it again, or send a screenshot.";
  if (PDF_ACTIVE.test(text)) return "This PDF contains scripts or attached files. Send a screenshot instead.";
  return null;
}

const scanUnavailable = (field: string) => {
  const message = "PDF files can't be checked for viruses right now. Try again in a few minutes, or send a photo or screenshot instead.";
  return new HttpProblem({ status: 503, slug: "virus-scan-unavailable", title: "The file could not be checked", detail: message, errors: [{ path: field, message }] });
};

/** Refuses an infected PDF, and any PDF while the scanner can't answer (owner's decision, 22 Dec 2026). */
async function scanPdf(file: Buffer, uploadKey: string, field: string): Promise<void> {
  let result: ScanResult;
  try {
    result = await scanFile(file);
  } catch (err) {
    logger.error({ err }, "virus scanner not available: PDF refused");
    throw scanUnavailable(field);
  }
  if (result.clean) return;
  logger.warn({ signature: result.signature, uploadKey }, "virus scan refused an uploaded PDF");
  await discardFiles([uploadKey]);
  // compose.yaml: a file clamd can't open completely is reported too, instead of passing as clean.
  const message = result.signature.startsWith("Heuristics.Encrypted")
    ? "This PDF is protected, so it can't be checked for viruses. Send a screenshot instead."
    : result.signature.startsWith("Heuristics.Limits")
      ? "This PDF is too complex to check. Send a screenshot instead."
      : "This file did not pass the virus check. Send a screenshot instead.";
  throw validationFailed([{ path: field, message }]);
}

/** Checks an upload and stores it. The upload itself stays, so a form that fails can be sent again. */
export async function publishProof(uploadKey: string, field = "proofKey"): Promise<PublishedProof> {
  if (!isStorageConfigured()) throw storageUnavailable();
  const refuse = (message: string) => validationFailed([{ path: field, message }]);
  const storage = getStorage();
  let original: Buffer;
  try {
    original = await storage.get(uploadKey);
  } catch {
    throw refuse("The file was not uploaded. Choose it again.");
  }
  if (original.length > PROOF_MAX_BYTES) throw refuse("The file is larger than 10 MB");

  let file: Omit<PublishedProof, "bytes"> & { body: Buffer };
  if (original.subarray(0, 5).toString("latin1") === "%PDF-") {
    const problem = checkPdf(original);
    if (problem) throw refuse(problem);
    await scanPdf(original, uploadKey, field);
    file = { key: `proofs/${randomUUID()}.pdf`, mime: "application/pdf", body: original };
  } else {
    if (sniff(original) === null) throw refuse("Use a JPEG, PNG or WebP image, or a PDF");
    const [image] = (await encodeVariants(original, [IMAGE_MAX_EDGE])) ?? [];
    if (!image) throw refuse("The image could not be read");
    file = { key: `proofs/${randomUUID()}.webp`, mime: "image/webp", body: image.data };
  }
  await storage.put(file.key, file.body, file.mime);
  return { key: file.key, mime: file.mime, bytes: file.body.length };
}

/** Removes files nothing refers to any more. A failure leaves a private, unreferenced object behind. */
export async function discardFiles(keys: string[]): Promise<void> {
  if (!isStorageConfigured()) return;
  const storage = getStorage();
  await Promise.all(keys.map((key) => storage.remove(key).catch((err: unknown) => logger.warn({ err }, "could not remove a payment proof file"))));
}

/** `uploadedBy` null: the donor sent it with the form. */
export async function insertProof(tx: Executor, donationId: string, proof: PublishedProof, uploadedBy: string | null): Promise<void> {
  await tx.insert(donationProofs).values({ donationId, storageKey: proof.key, mimeType: proof.mime, bytes: proof.bytes, uploadedBy });
}
