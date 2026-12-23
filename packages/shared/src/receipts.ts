import { z } from "zod";
import { idSchema, paginationQuerySchema } from "./common";
import { RECEIPT_STATUSES } from "./constants";

export const receiptStatusSchema = z.enum(RECEIPT_STATUSES);
export type ReceiptStatus = z.infer<typeof receiptStatusSchema>;

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

export const receiptIssueSchema = z.object({
  donationId: idSchema,
  /** Also email the PDF to the donor once it has been generated. */
  email: z.boolean().default(false),
});
export type ReceiptIssue = z.infer<typeof receiptIssueSchema>;
export type ReceiptIssueInput = z.input<typeof receiptIssueSchema>;

export const receiptVoidSchema = z.object({
  reason: z.string().trim().min(3, "Give a reason for voiding the receipt").max(500),
});
export type ReceiptVoid = z.infer<typeof receiptVoidSchema>;

export const receiptListQuerySchema = paginationQuerySchema.extend({
  donationId: z.preprocess(emptyToUndefined, idSchema.optional()),
  status: z.preprocess(emptyToUndefined, receiptStatusSchema.optional()),
});
export type ReceiptListQuery = z.infer<typeof receiptListQuerySchema>;

export interface Receipt {
  id: string;
  receiptNo: string;
  donationId: string;
  donorId: string;
  donorName: string;
  donorCode: string;
  /**
   * The address the receipt is emailed to. Null when the donor has no email on file, and also
   * when the caller did not add the donor (contacts are the donor's owner's): see donorHasEmail.
   */
  donorEmail: string | null;
  /** The donor has an email on file, so the receipt can be emailed (even when it is not shown). */
  donorHasEmail: boolean;
  /** The donor has a phone number on file, so the receipt can be sent on WhatsApp. */
  donorHasPhone: boolean;
  /** The last time the receipt was sent on WhatsApp (accepted by WhatsApp), or null. */
  whatsappSentAt: string | null;
  /** The WhatsApp number it was last sent from (WhatsappNumber.id); null when not sent, or sent from the default number. */
  whatsappFrom: string | null;
  issuedOn: string;
  amount: string;
  currency: string;
  status: ReceiptStatus;
  voidedReason: string | null;
  /** False until the worker has rendered and stored the PDF. */
  pdfReady: boolean;
  createdAt: string;
}

/** 202 response of POST /receipts. Poll `jobId` at GET /jobs/:id. */
export interface ReceiptIssued {
  receiptId: string;
  receiptNo: string;
  jobId: string;
}

/** 202 response of POST /receipts/:id/email. */
export interface ReceiptEmailQueued {
  jobId: string;
}

// ---------- Sending a receipt on WhatsApp (owner's request, 16 Dec 2026) ----------
//
// GET  /receipts/:id/whatsapp → ReceiptWhatsappPreview: what the send window shows.
// POST /receipts/:id/whatsapp (receiptWhatsappSendSchema) → 200 ReceiptWhatsappSent.
// Same permission and data scope as emailing a receipt (receipts:issue). The receipt always goes
// to the phone number on the donor's record (owner's rule); it cannot be typed in.
//
// Errors of the POST (problem slugs), and what the window should do:
//  - 409 conflict: the receipt is voided, or its PDF is still being generated.
//  - 422 whatsapp-no-phone: the donor has no usable phone number on file (edit the donor first).
//  - 422 validation-failed on `from`: that number is no longer offered. Load the preview again.
//  - 422 whatsapp-rejected: the WhatsApp service refused the number or the message; detail says why.
//  - 503 whatsapp-not-configured: WhatsApp sending is not set up (or its key is refused). Tell an admin.
//  - 503 whatsapp-not-connected: the chosen number is offline, or the list of numbers can't be read. Try later (Retry-After).
//  - 429 whatsapp-limit: the chosen number's sending limit is reached. Retry-After says when.
//  - 409 whatsapp-in-progress: this very send is still going out. Ask again with the SAME sendId.
//  - 504 whatsapp-timeout: no answer in time. Trying again with the SAME sendId is safe: it is never
//    sent twice.
//  - 502 whatsapp-failed: nothing was sent. Sending again needs a NEW sendId.
//  - 502 whatsapp-unconfirmed: it may or may not have arrived. Ask the donor before sending again
//    (with a NEW sendId).
//
// Sending from another number (`from`) after an error needs a NEW sendId, and only after
// whatsapp-failed, -limit, -not-connected or -rejected (nothing was sent). After a timeout or
// "unconfirmed" the donor may already have the message. A retry keeps the same `from` and `sendId`.

/** One of the club's WhatsApp numbers that messages can be sent from. */
export interface WhatsappNumber {
  /** Sent back unchanged as `from`: "HOPE_OPERATIONS". */
  id: string;
  /** For people: "HOPE OPERATIONS". */
  name: string;
  /** Preselect this one. */
  isDefault: boolean;
  /** False while the number is disconnected: show it as "not connected" and don't let it be chosen. */
  ready: boolean;
  /**
   * How many more different people it can message before resetAt (WhatsApp's daily limit). At 0 it can
   * still message people it messaged in the last 24 hours, so warn rather than block.
   */
  peopleRemaining: number;
  /** When the count next goes down; null when nobody was messaged in the last 24 hours. */
  resetAt: string | null;
}

/** `from`: which of the club's numbers sends. Never typed in: always an id from the list. */
export const whatsappFromSchema = z.string().min(1).max(100);

/** WhatsApp's limit for a file's caption. */
export const WHATSAPP_CAPTION_MAX = 1024;

export const receiptWhatsappSendSchema = z.object({
  /**
   * Made by the portal when the send window opens (crypto.randomUUID()), and kept for retries of
   * the same send: the service sends one message per sendId, however often it is asked.
   */
  sendId: idSchema,
  /** Shown under the PDF. May be empty (the PDF alone). */
  caption: z
    .string()
    .trim()
    .max(WHATSAPP_CAPTION_MAX, `Keep the message under ${WHATSAPP_CAPTION_MAX} characters`)
    .default(""),
  /** The number to send from (WhatsappNumber.id). Left out: the default number. */
  from: whatsappFromSchema.optional(),
});
export type ReceiptWhatsappSend = z.infer<typeof receiptWhatsappSendSchema>;
export type ReceiptWhatsappSendInput = z.input<typeof receiptWhatsappSendSchema>;

/** Why a receipt cannot be sent on WhatsApp right now; null when it can. */
export type ReceiptWhatsappBlocker = "not-configured" | "no-phone" | "voided" | "pdf-pending";

export interface ReceiptWhatsappPreview {
  /**
   * The number it will go to, with its country code: "+92 300 1234567". Masked
   * ("+92 300 ••• 4567") when the caller did not add the donor (contacts are the donor's owner's).
   * Null when the donor has no usable number.
   */
  to: string | null;
  masked: boolean;
  /** A suggested message; staff may change it. */
  caption: string;
  /** The PDF's name as the donor sees it: "RCPT-2026-000184.pdf". */
  fileName: string;
  lastSentAt: string | null;
  blocker: ReceiptWhatsappBlocker | null;
  /**
   * The numbers to choose from in "Send from", asked live. Null when WhatsApp is not configured or the
   * service did not answer: say so and disable Send, don't guess a number.
   */
  numbers: WhatsappNumber[] | null;
  /** @deprecated Use `numbers`. The state of the default number, for windows without the choice. */
  service: {
    /** False while the club's WhatsApp number is disconnected. */
    ready: boolean;
    /** How many more different people can be messaged before resetAt (WhatsApp's daily limit). */
    peopleRemaining: number;
    resetAt: string;
  } | null;
}

/** 200 response of POST /receipts/:id/whatsapp. */
export interface ReceiptWhatsappSent {
  receiptId: string;
  /** "+92 300 1234567", masked as in the preview. */
  to: string;
  sentAt: string;
}
