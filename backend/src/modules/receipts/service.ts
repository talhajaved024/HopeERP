import type {
  Paginated,
  Receipt,
  ReceiptEmailQueued,
  ReceiptIssue,
  ReceiptIssued,
  ReceiptListQuery,
  ReceiptWhatsappBlocker,
  ReceiptWhatsappPreview,
  ReceiptWhatsappSend,
  ReceiptWhatsappSent,
} from "@hope/shared";
import { getEnv } from "../../config/env";
import { maskPhone } from "../../lib/logger";
import { assertNumberOffered, getWhatsappSender, whatsappNotConfigured } from "../../lib/whatsapp";
import { audit } from "../../db/tx";
import { HttpProblem } from "../../lib/problem";
import { formatDocumentMoney } from "./document";
import { db } from "../../db/client";
import { withAuditTx, type Actor } from "../../db/tx";
import { enqueue } from "../../jobs/queue";
import { renderPdf } from "../../lib/browser-pool";
import { sha256 } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { money } from "../../lib/money";
import { decodeCursor, toPage } from "../../lib/pagination";
import { conflict, notFound, unprocessable, validationFailed } from "../../lib/problem";
import { getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import * as donationsRepo from "../donations/repository";
import { receiptHtml } from "./document";
import { ownsDonor, type RecordScope } from "../access/scope";
import * as repo from "./repository";
import type { ReceiptRow } from "./repository";
import { displayPhone, openField, whatsappNumber } from "../donors/contacts";

const CURSOR_SCOPE = "receipts";
const DOWNLOAD_URL_SECONDS = 60;

export interface ReceiptJob {
  receiptId: string;
  /** Recorded as the actor of the file-hash update. */
  actorId: string;
  /** Queue the email once the PDF is stored. */
  email: boolean;
}

export type EmailJob =
  | { kind: "plain"; to: string; subject: string; text: string }
  | { kind: "receipt"; receiptId: string; actorId: string };

/** The donor's address is shown only to whoever added the donor (or a role that sees all). */
function toReceipt(row: ReceiptRow, scope: RecordScope): Receipt {
  return {
    id: row.id,
    receiptNo: row.receiptNo,
    donationId: row.donationId,
    donorId: row.donorId,
    donorName: row.donorName,
    donorCode: row.donorCode,
    donorEmail: ownsDonor(row.donorCreatedBy, scope) ? openField(row.donorEmailEnc) : null,
    donorHasEmail: row.donorEmailEnc !== null,
    donorHasPhone: row.donorPhoneEnc !== null,
    whatsappSentAt: row.whatsappSentAt ? toIso(row.whatsappSentAt) : null,
    whatsappFrom: row.whatsappFrom,
    issuedOn: row.issuedOn,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    voidedReason: row.voidedReason,
    pdfReady: row.pdfReady,
    createdAt: toIso(row.createdAt),
  };
}

const noDonorEmail = () =>
  validationFailed(
    [{ path: "email", message: "This donor has no email address on file" }],
    "The receipt cannot be emailed",
  );

const receiptVoided = () => conflict("This receipt has been voided");

async function mustFind(id: string): Promise<ReceiptRow> {
  const row = await repo.findById(db, id);
  if (!row) throw notFound("Receipt");
  return row;
}

export async function listReceipts(query: ReceiptListQuery, scope: RecordScope): Promise<Paginated<Receipt>> {
  const rows = await repo.list(db, query, decodeCursor(CURSOR_SCOPE, query.cursor), scope);
  return toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.createdAt, r.id], (row) => toReceipt(row, scope));
}

export async function getReceipt(id: string, scope: RecordScope): Promise<Receipt> {
  return toReceipt(await mustFind(id), scope);
}

/**
 * Issues a receipt for what has been PAID on a donation (docs/02-backend.md §9):
 *  1. one transaction: check the rules, take the next gap-free number, insert the row;
 *  2. after commit: queue the PDF job and answer 202.
 * Rules: something must have been paid; one non-voided receipt per donation (the partial
 * unique index turns a second one into a 409).
 */
export async function issueReceipt(
  input: ReceiptIssue,
  actor: Actor & { id: string },
): Promise<ReceiptIssued> {
  // Checked first so a missing bucket never burns a receipt number.
  if (!isStorageConfigured()) throw storageUnavailable();

  const created = await withAuditTx(actor, async (tx) => {
    const donation = await donationsRepo.lockById(tx, input.donationId);
    if (!donation) throw validationFailed([{ path: "donationId", message: "Donation not found" }]);
    if (!money(donation.amountPaid).greaterThan(0)) {
      throw unprocessable(
        "donation-unpaid",
        "Nothing has been paid",
        "A receipt can only be issued once a payment has been recorded",
        [{ path: "donationId", message: "No payment has been recorded for this donation" }],
      );
    }
    if (input.email && !(await repo.donorEmailForDonation(tx, input.donationId))) throw noDonorEmail();

    const receiptNo = await repo.nextReceiptNo(tx);
    const year = receiptNo.split("-")[1] ?? "unknown";
    const id = await repo.insert(tx, {
      receiptNo,
      donationId: input.donationId,
      amount: donation.amountPaid,
      currency: donation.currency,
      storageKey: `receipts/${year}/${receiptNo}.pdf`,
      issuedBy: actor.id,
    });
    return { id, receiptNo };
  });

  const jobId = await enqueue<ReceiptJob>(
    "receipts",
    { receiptId: created.id, actorId: actor.id, email: input.email },
    { ownerId: actor.id },
  );
  return { receiptId: created.id, receiptNo: created.receiptNo, jobId };
}

/** Worker step: render → store privately → record the file hash (tamper evidence). */
export async function generateReceiptPdf(job: ReceiptJob): Promise<{ receiptId: string; emailJobId?: string }> {
  const data = await repo.documentData(db, job.receiptId);
  if (!data) throw new Error(`Receipt ${job.receiptId} not found`);

  const pdf = await renderPdf(receiptHtml(data));
  await getStorage().put(data.storageKey, pdf, "application/pdf");
  await withAuditTx({ id: job.actorId, ip: null }, (tx) => repo.attachFile(tx, data.id, sha256(pdf)));

  if (!job.email) return { receiptId: data.id };
  const emailJobId = await enqueue<EmailJob>(
    "email",
    { kind: "receipt", receiptId: data.id, actorId: job.actorId },
    { ownerId: job.actorId },
  );
  return { receiptId: data.id, emailJobId };
}

export async function emailReceipt(id: string, actor: Actor & { id: string }): Promise<ReceiptEmailQueued> {
  const receipt = await mustFind(id);
  if (receipt.status === "voided") throw receiptVoided();
  if (!receipt.pdfReady) throw conflict("The receipt PDF is still being generated");
  if (!receipt.donorEmailEnc) throw noDonorEmail();
  const jobId = await enqueue<EmailJob>(
    "email",
    { kind: "receipt", receiptId: id, actorId: actor.id },
    { ownerId: actor.id },
  );
  return { jobId };
}

/** Receipts are never deleted: they are voided, with a mandatory reason. */
export function voidReceipt(id: string, reason: string, actor: Actor, scope: RecordScope): Promise<Receipt> {
  return withAuditTx(actor, async (tx) => {
    const current = await repo.lockById(tx, id);
    if (!current) throw notFound("Receipt");
    if (current.status === "voided") throw receiptVoided();
    await repo.markVoided(tx, id, reason);
    const updated = await repo.findById(tx, id);
    if (!updated) throw new Error("Voided receipt could not be read back");
    return toReceipt(updated, scope);
  });
}

/** A 60-second signed URL to the private object. Voided receipts are not handed out as valid. */
export async function downloadUrl(id: string): Promise<string> {
  const receipt = await mustFind(id);
  if (receipt.status === "voided") throw receiptVoided();
  if (!receipt.pdfReady) throw conflict("The receipt PDF is still being generated");
  return getStorage().signedGetUrl(receipt.storageKey, DOWNLOAD_URL_SECONDS, {
    downloadName: `${receipt.receiptNo}.pdf`,
  });
}

/** The same HTML the PDF is made from (a voided receipt carries a VOID banner). */
export async function previewHtml(id: string): Promise<string> {
  const data = await repo.documentData(db, id);
  if (!data) throw notFound("Receipt");
  return receiptHtml(data);
}

// ---------- WhatsApp (owner's request, 16 Dec 2026) -------------------------
// Always to the phone number on the donor's record; staff who did not add the donor see it
// masked (owner's choices). Same permission and data scope as emailing.

const noDonorPhone = () =>
  new HttpProblem({
    status: 422,
    slug: "whatsapp-no-phone",
    title: "No WhatsApp number",
    detail: "This donor has no usable phone number on file. Add one to the donor's record, with its country code if it isn't Pakistani.",
  });

function whatsappBlocker(row: ReceiptRow, number: string | null): ReceiptWhatsappBlocker | null {
  if (row.status === "voided") return "voided";
  if (!number) return "no-phone";
  if (!row.pdfReady) return "pdf-pending";
  if (!getWhatsappSender()) return "not-configured";
  return null;
}

function suggestedCaption(row: ReceiptRow): string {
  const org = getEnv().org.name;
  return (
    `Dear ${row.donorName}, thank you for your donation of ${formatDocumentMoney(row.amount, row.currency)} to ${org}. ` +
    `Your receipt ${row.receiptNo} is attached.`
  );
}

export async function whatsappPreview(id: string, scope: RecordScope): Promise<ReceiptWhatsappPreview> {
  const row = await mustFind(id);
  const number = whatsappNumber(openField(row.donorPhoneEnc));
  const masked = !ownsDonor(row.donorCreatedBy, scope);
  const numbers = (await getWhatsappSender()?.numbers()) ?? null;
  const main = numbers?.find((n) => n.isDefault);
  return {
    to: number ? displayPhone(number, masked) : null,
    masked,
    caption: suggestedCaption(row),
    fileName: `${row.receiptNo}.pdf`,
    lastSentAt: row.whatsappSentAt ? toIso(row.whatsappSentAt) : null,
    blocker: whatsappBlocker(row, number),
    numbers,
    service: main ? { ready: main.ready, peopleRemaining: main.peopleRemaining, resetAt: main.resetAt ?? "" } : null,
  };
}

export async function sendWhatsapp(
  id: string,
  body: ReceiptWhatsappSend,
  actor: Actor & { id: string },
  scope: RecordScope,
): Promise<ReceiptWhatsappSent> {
  const row = await mustFind(id);
  if (row.status === "voided") throw receiptVoided();
  const number = whatsappNumber(openField(row.donorPhoneEnc));
  if (!number) throw noDonorPhone();
  if (!row.pdfReady) throw conflict("The receipt PDF is still being generated");
  const sender = getWhatsappSender();
  if (!sender) throw whatsappNotConfigured();
  await assertNumberOffered(sender, body.from);

  const pdf = await getStorage().get(row.storageKey);
  const result = await sender.send({
    from: body.from,
    to: number,
    text: body.caption,
    attachments: [{ type: "document", mimetype: "application/pdf", filename: `${row.receiptNo}.pdf`, data: pdf }],
    idempotencyKey: `hope-receipt-${body.sendId}`,
  });

  const shown = displayPhone(number, !ownsDonor(row.donorCreatedBy, scope));
  const sentAt = await withAuditTx(actor, async (tx) => {
    const at = await repo.markWhatsappSent(tx, row.id, body.from ?? null);
    await audit(tx, {
      action: "RECEIPT_WHATSAPP_SENT",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "receipts",
      recordId: row.id,
      // Never the full number: the audit log is read by people who may not see contacts.
      data: { receiptNo: row.receiptNo, from: body.from ?? null, to: maskPhone(number), messageId: result.id, status: result.status, replayed: result.replayed },
    });
    return at;
  });
  return { receiptId: row.id, to: shown, sentAt: toIso(sentAt) };
}
