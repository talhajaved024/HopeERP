import { and, eq, isNull } from "drizzle-orm";
import type { DonationForm, FormPhone, FormPhoneResult, FormProofPresign, FormSubmit, ImagePresigned } from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { donationSubmissions, donors } from "../../db/tables";
import { withAuditTx } from "../../db/tx";
import { limitDonationForm } from "../../middleware/rate-limit";
import { encryptField } from "../../lib/crypto";
import { keyReused } from "../../lib/once";
import { validationFailed } from "../../lib/problem";
import { assertPaymentMode, projectChoice } from "../donations/service";
import { discardFiles, presignProof, publishProof, type PublishedProof } from "../donation-proofs/files";
import { emailLookup, phoneLookup, requestLookup } from "../donors/contacts";
import { getCatalog } from "../lookups/catalog";
import { notify } from "../notifications/events";
import { assertPayable } from "../payments/service";
import { openLink } from "./links";

/** Active donors with this number, however it was typed. More than one only for records older than the one-number rule. */
export function donorsByPhone(ex: Executor, phoneHash: Buffer) {
  return ex
    .select({ id: donors.id, donorCode: donors.donorCode, fullName: donors.fullName })
    .from(donors)
    .where(and(eq(donors.phoneHash, phoneHash), isNull(donors.deletedAt)))
    .orderBy(donors.donorCode)
    .limit(10);
}

/**
 * Owner's decision: a donor recognises themselves, a stranger does not get the full name.
 * "Ahmed Raza Khan" → "Ahmed K."; a single word → "Ah…".
 */
export function greetingName(fullName: string): string {
  const words = fullName.trim().split(/\s+/);
  const first = words[0] ?? "";
  const last = words.length > 1 ? [...(words.at(-1) ?? "")][0] : undefined;
  return last ? `${first} ${last.toUpperCase()}.` : `${[...first].slice(0, 2).join("")}…`;
}

export async function openForm(token: string): Promise<DonationForm> {
  await openLink(token);
  const { projectNames, projectTypes, paymentMethods, statuses } = await getCatalog();
  return {
    projectNames: [...projectNames],
    // A type that is not linked to a project is never offered.
    projectTypes: projectTypes.filter((t) => t.projectCode !== null),
    paymentMethods: [...paymentMethods],
    genders: [...statuses.gender],
    paymentModes: [...statuses.payment_mode],
  };
}

export async function checkPhone(input: FormPhone, ip: string | null): Promise<FormPhoneResult> {
  const link = await openLink(input.token);
  await limitDonationForm("phone", ip, link.id);
  const found = await donorsByPhone(db, phoneLookup(input.phone));
  const names = new Set(found.map((d) => greetingName(d.fullName)));
  return { registered: found.length > 0, greetingName: names.size === 1 ? ([...names][0] as string) : null };
}

export async function presignUpload(input: FormProofPresign, ip: string | null): Promise<ImagePresigned> {
  const link = await openLink(input.token);
  await limitDonationForm("upload", ip, link.id);
  return presignProof(link.id, input);
}

/** True when this form was already received; refuses its key with other details. */
async function receivedBefore(key: string, requestHash: Buffer): Promise<boolean> {
  const [earlier] = await db.select({ hash: donationSubmissions.requestHash }).from(donationSubmissions).where(eq(donationSubmissions.idempotencyKey, key)).limit(1);
  if (earlier && !requestHash.equals(earlier.hash)) throw keyReused();
  return earlier !== undefined;
}

/**
 * Stores the form for staff to check. No donor, donation or payment is recorded here. The answer says
 * nothing about whether the email address or Transaction ID is already known: staff see that.
 */
export async function submitForm(input: FormSubmit, idempotencyKey: string, ip: string | null): Promise<{ replayed: boolean }> {
  const link = await openLink(input.token);
  const requestHash = requestLookup(JSON.stringify(input));
  if (await receivedBefore(idempotencyKey, requestHash)) return { replayed: true };
  await limitDonationForm("submit", ip, link.id);

  if (!input.proofKey.startsWith(`quarantine/proofs/${link.id}/`)) throw validationFailed([{ path: "proofKey", message: "Upload the file again" }]);
  assertPaymentMode(input);
  await assertPayable(input.payment, "payment.");
  await projectChoice(input.projectNameCode ?? null, input.projectTypeCode ?? null);
  const [known] = await donorsByPhone(db, phoneLookup(input.phone));
  if (!known && !input.donor) throw validationFailed([{ path: "donor.fullName", message: "Enter your full name" }]);

  let proof: PublishedProof | null = null;
  try {
    const published = (proof = await publishProof(input.proofKey));
    await withAuditTx({ id: null, ip }, async (tx) => {
      const [row] = await tx
        .insert(donationSubmissions)
        .values({
          linkId: link.id,
          ownerId: link.ownerId,
          idempotencyKey,
          requestHash,
          fullName: input.donor?.fullName ?? null,
          gender: input.donor?.gender ?? null,
          phoneEnc: encryptField(input.phone),
          phoneHash: phoneLookup(input.phone),
          emailEnc: input.donor?.email ? encryptField(input.donor.email) : null,
          emailHash: input.donor?.email ? emailLookup(input.donor.email) : null,
          city: input.donor?.city ?? null,
          country: input.donor?.country ?? null,
          amount: input.amount,
          currency: input.currency,
          purpose: input.purpose ?? null,
          beneficiaryName: input.beneficiaryName ?? null,
          projectNameCode: input.projectNameCode ?? null,
          projectTypeCode: input.projectTypeCode ?? null,
          paymentMode: input.paymentMode,
          paymentMethod: input.payment.method,
          paymentAmount: input.payment.amount,
          paymentDate: input.payment.paymentDate,
          transactionRef: input.payment.transactionRef ?? null,
          proofKey: published.key,
          proofMime: published.mime,
          proofBytes: published.bytes,
        })
        .returning({ id: donationSubmissions.id });
      if (!row) throw new Error("Submission insert returned no row");
      await notify(tx, {
        kind: "donation_submitted",
        actorId: null,
        entity: { type: "submission", id: row.id },
        summary: { subject: known?.fullName ?? input.donor?.fullName, code: known?.donorCode, amount: input.amount, currency: input.currency },
      });
    });
  } catch (err) {
    if (proof) await discardFiles([proof.key]);
    // Sent twice at once: the other request saved it, and may have used up the upload.
    if (await receivedBefore(idempotencyKey, requestHash)) return { replayed: true };
    throw err;
  }
  await discardFiles([input.proofKey]);
  return { replayed: false };
}
