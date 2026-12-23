import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import {
  REFERENCE_USED,
  type DonationForm,
  type DonorSubmission,
  type DonorSubmissionList,
  type FormPhone,
  type FormPhoneResult,
  type FormProofPresign,
  type FormSubmit,
  type ImagePresigned,
  type PortalSubmit,
  type ProofPresign,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { donationSubmissions, donors, projectNames, projectTypes, users } from "../../db/tables";
import { withAuditTx } from "../../db/tx";
import { limitDonationForm } from "../../middleware/rate-limit";
import { encryptField } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { keyReused } from "../../lib/once";
import { HttpProblem, notFound, validationFailed } from "../../lib/problem";
import { assertPaymentMode, projectChoice } from "../donations/service";
import { discardFiles, presignProof, publishProof, type PublishedProof } from "../donation-proofs/files";
import { emailLookup, phoneLookup, requestLookup } from "../donors/contacts";
import { getCatalog } from "../lookups/catalog";
import { notify } from "../notifications/events";
import { assertPayable } from "../payments/service";
import { mayRecordDonations, openLink } from "./links";
import { referenceUsed } from "./references";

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

/** The lists the form offers, on the public page and in the donor portal. */
export async function formLists(): Promise<DonationForm> {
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

export async function openForm(token: string): Promise<DonationForm> {
  await openLink(token);
  return formLists();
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

const REFERENCE_MESSAGE = "We already have a donation with this reference number. Check the number on your receipt, or contact our representative.";

/** Where a form came from: a staff member's link, or a donor's own portal account. */
type Origin =
  | { linkId: string; ownerId: string; donor: null; contact: Pick<FormSubmit, "phone" | "donor"> }
  | { linkId: null; ownerId: string | null; donor: DonorRef; contact: null };
type DonorRef = { id: string; donorCode: string; fullName: string };

/**
 * Stores a form for staff to check. No donor, donation or payment is recorded here. `folder` is where its
 * proof was uploaded: nobody can send a file that someone else uploaded.
 */
async function receive(origin: Origin, folder: string, input: PortalSubmit, request: { key: string; hash: Buffer; ip: string | null }): Promise<void> {
  if (!input.proofKey.startsWith(`quarantine/proofs/${folder}/`)) throw validationFailed([{ path: "proofKey", message: "Upload the file again" }]);
  assertPaymentMode(input);
  await assertPayable(input.payment, "payment.");
  await projectChoice(input.projectNameCode ?? null, input.projectTypeCode ?? null);
  const { contact } = origin;
  const known = origin.donor ?? (await donorsByPhone(db, phoneLookup(origin.contact.phone)))[0];
  if (!known && !contact?.donor) throw validationFailed([{ path: "donor.fullName", message: "Enter your full name" }]);

  let proof: PublishedProof | null = null;
  try {
    const published = (proof = await publishProof(input.proofKey));
    await withAuditTx({ id: null, ip: request.ip }, async (tx) => {
      // Two forms with one reference number wait for each other here, so the second one is refused.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(app.reference_key(${input.payment.transactionRef}), 62))`);
      if (await referenceUsed(tx, input.payment)) {
        throw new HttpProblem({
          status: 409,
          slug: REFERENCE_USED,
          title: "This donation was already sent",
          detail: REFERENCE_MESSAGE,
          errors: [{ path: "payment.transactionRef", message: REFERENCE_MESSAGE }],
        });
      }
      const [row] = await tx
        .insert(donationSubmissions)
        .values({
          linkId: origin.linkId,
          donorId: origin.donor?.id ?? null,
          ownerId: origin.ownerId,
          idempotencyKey: request.key,
          requestHash: request.hash,
          fullName: contact?.donor?.fullName ?? null,
          gender: contact?.donor?.gender ?? null,
          phoneEnc: contact ? encryptField(contact.phone) : null,
          phoneHash: contact ? phoneLookup(contact.phone) : null,
          emailEnc: contact?.donor?.email ? encryptField(contact.donor.email) : null,
          emailHash: contact?.donor?.email ? emailLookup(contact.donor.email) : null,
          city: contact?.donor?.city ?? null,
          country: contact?.donor?.country ?? null,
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
          transactionRef: input.payment.transactionRef,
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
        summary: { subject: known?.fullName ?? contact?.donor?.fullName, code: known?.donorCode, amount: input.amount, currency: input.currency },
      });
    });
  } catch (err) {
    if (proof) await discardFiles([proof.key]);
    throw err;
  }
  await discardFiles([input.proofKey]);
}

/** Runs `send` unless this form was already received; the same form sent twice at once is received once. */
async function once(request: { key: string; hash: Buffer }, send: () => Promise<void>): Promise<{ replayed: boolean }> {
  if (await receivedBefore(request.key, request.hash)) return { replayed: true };
  try {
    await send();
    return { replayed: false };
  } catch (err) {
    // The other request saved it, and may have used up the upload or the reference number.
    if (await receivedBefore(request.key, request.hash)) return { replayed: true };
    throw err;
  }
}

/** From a staff member's link. The answer says nothing about whether the email address is already known. */
export async function submitForm(input: FormSubmit, key: string, ip: string | null): Promise<{ replayed: boolean }> {
  const link = await openLink(input.token);
  const request = { key, hash: requestLookup(JSON.stringify(input)), ip };
  return once(request, async () => {
    await limitDonationForm("submit", ip, link.id);
    await receive({ linkId: link.id, ownerId: link.ownerId, donor: null, contact: input }, link.id, input, request);
  });
}

// ---------- The donor's own portal account ------------------------------
export async function presignPortalUpload(accountId: string, input: ProofPresign, ip: string | null): Promise<ImagePresigned> {
  await limitDonationForm("upload", ip, accountId);
  return presignProof(accountId, input);
}

/**
 * From a signed-in donor. It goes to the staff member who added the donor, if they can still record
 * donations; otherwise to nobody in particular, and roles that see all records take care of it.
 */
export async function submitFromPortal(account: { accountId: string; donorId: string }, input: PortalSubmit, key: string, ip: string | null): Promise<{ replayed: boolean }> {
  const request = { key, hash: requestLookup(JSON.stringify([account.donorId, input])), ip };
  return once(request, async () => {
    await limitDonationForm("submit", ip, account.accountId);
    const [donor] = await db
      .select({ id: donors.id, donorCode: donors.donorCode, fullName: donors.fullName, ownerId: users.id, role: users.effectiveRole })
      .from(donors)
      .leftJoin(users, and(eq(users.id, donors.createdBy), eq(users.isActive, true)))
      .where(and(eq(donors.id, account.donorId), isNull(donors.deletedAt)))
      .limit(1);
    if (!donor) throw notFound("Donor");
    const ownerId = donor.ownerId && donor.role && (await mayRecordDonations(donor.role)) ? donor.ownerId : null;
    await receive({ linkId: null, ownerId, donor, contact: null }, account.accountId, input, request);
  });
}

/** What this donor sent from the portal that is still waiting, or was rejected. The staff note is not shown. */
export async function listOwnSubmissions(donorId: string): Promise<DonorSubmissionList> {
  const s = donationSubmissions;
  const rows = await db
    .select({ row: s, projectNameLabel: projectNames.label, projectTypeLabel: projectTypes.label })
    .from(s)
    .leftJoin(projectNames, eq(projectNames.code, s.projectNameCode))
    .leftJoin(projectTypes, eq(projectTypes.code, s.projectTypeCode))
    .where(and(eq(s.donorId, donorId), ne(s.status, "accepted")))
    .orderBy(desc(s.createdAt))
    .limit(100);
  return {
    data: rows.map(({ row, projectNameLabel, projectTypeLabel }) => ({
      id: row.id,
      status: row.status as DonorSubmission["status"],
      createdAt: toIso(row.createdAt),
      amount: row.amount,
      currency: row.currency,
      paymentDate: row.paymentDate,
      referenceNo: row.transactionRef,
      projectNameLabel,
      projectTypeLabel,
    })),
  };
}
