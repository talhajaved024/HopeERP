// Sending a receipt to the donor on WhatsApp (owner's request, 16 Dec 2026): always to the number
// on the donor's record, masked for staff who did not add the donor, through the Whatix service
// (replaced here by a fake sender: tests never reach the real one).
import { randomInt, randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Donation, Donor, ReceiptIssued, ReceiptWhatsappPreview } from "@hope/shared";
import { drainJobs, holdJobs } from "../../src/jobs/queue";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setStorage, type ObjectStorage } from "../../src/lib/storage";
import {
  problemFromWhatix,
  setWhatsappSender,
  type WhatsappMessage,
  type WhatsappSender,
} from "../../src/lib/whatsapp";
import { Client, clientFor, query, slug, uniquePhone } from "../helpers";

let finance: Client;
/** May issue receipts, but sees only their own records (Finance sees all since 0054). */
let colleague: Client;
let viewer: Client;

const objects = new Map<string, Buffer>();
const storage: ObjectStorage = {
  put: async (key, body) => void objects.set(key, body),
  get: async (key) => {
    const body = objects.get(key);
    if (!body) throw new Error(`no object ${key}`);
    return body;
  },
  remove: async (key) => void objects.delete(key),
  presignedPutUrl: async (key) => `https://storage.test/${key}`,
  signedGetUrl: async (key) => `https://storage.test/${key}`,
};

/** What the fake service received, and what it answers next. */
const sent: WhatsappMessage[] = [];
let nextFailure: Response | null = null;
const firstIds = new Map<string, string>();
const fakeSender: WhatsappSender = {
  async send(message) {
    if (nextFailure) {
      const failure = nextFailure;
      nextFailure = null;
      throw await problemFromWhatix(failure);
    }
    const earlier = firstIds.get(message.idempotencyKey);
    if (earlier) return { id: earlier, status: "sent", replayed: true };
    sent.push(message);
    const id = `msg-${sent.length}`;
    firstIds.set(message.idempotencyKey, id);
    return { id, status: "sent", replayed: false };
  },
  numbers: async () => [
    { id: "Hope_club_ads", name: "Hope club ads", isDefault: true, ready: true, peopleRemaining: 88, resetAt: "2026-12-17T09:15:00.000Z" },
    { id: "HOPE_OPERATIONS", name: "HOPE OPERATIONS", isDefault: false, ready: true, peopleRemaining: 150, resetAt: null },
  ],
};

const whatix = (status: number, body: object, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

beforeAll(async () => {
  setStorage(storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  ({ client: finance } = await clientFor("finance"));
  ({ client: colleague } = await clientFor("project_manager"));
  ({ client: viewer } = await clientFor("viewer"));
});

beforeEach(() => {
  sent.length = 0;
  nextFailure = null;
  setWhatsappSender(fakeSender);
});

afterEach(() => setWhatsappSender(fakeSender));

async function createDonor(by: Client, phone = uniquePhone()): Promise<Donor> {
  const res = await by.post("/v1/donors", { fullName: "WhatsApp Donor", phone, city: "Lahore", country: "PK" });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donor;
}

async function paidDonation(by: Client, donor: Donor, amount = "2500"): Promise<Donation> {
  const res = await by.post(
    "/v1/donations",
    {
      donorId: donor.id,
      donationDate: "2026-08-03",
      amount,
      purpose: "Winter relief",
      payment: { method: "bank_transfer", amount, paymentDate: "2026-08-04", transactionRef: `TX-${randomUUID()}` },
    },
    { "Idempotency-Key": randomUUID() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donation;
}

async function readyReceipt(by: Client, donor: Donor): Promise<ReceiptIssued> {
  const res = await by.post("/v1/receipts", { donationId: (await paidDonation(by, donor)).id });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await drainJobs();
  return res.body as ReceiptIssued;
}

/** "+92 3xx nnnnnnn" (helpers.uniquePhone) as WhatsApp digits and as shown. */
const digitsOf = (phone: string) => phone.replace(/\D/g, "");
const shownOf = (phone: string) => `+92 ${digitsOf(phone).slice(2, 5)} ${digitsOf(phone).slice(5)}`;

describe("GET /v1/receipts/:id/whatsapp", () => {
  it("shows the donor's number in full to whoever added the donor, a suggested message and the service state", async () => {
    const donor = await createDonor(finance);
    const receipt = await readyReceipt(finance, donor);

    const res = await finance.get(`/v1/receipts/${receipt.receiptId}/whatsapp`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const preview = res.body as ReceiptWhatsappPreview;
    expect(preview).toMatchObject({
      to: shownOf(donor.phone!),
      masked: false,
      fileName: `${receipt.receiptNo}.pdf`,
      lastSentAt: null,
      blocker: null,
      service: { ready: true, peopleRemaining: 88 },
      numbers: [{ id: "Hope_club_ads", isDefault: true }, { id: "HOPE_OPERATIONS", isDefault: false, resetAt: null }],
    });
    expect(preview.caption).toContain("WhatsApp Donor");
    expect(preview.caption).toContain("PKR 2,500.00");
    expect(preview.caption).toContain(receipt.receiptNo);
  });

  it("masks the number for staff who did not add the donor", async () => {
    const donor = await createDonor(finance);
    // A project manager records the donation and issues the receipt: they see the receipt, not the donor's contacts.
    const receipt = await readyReceipt(colleague, donor);

    const preview = (await colleague.get(`/v1/receipts/${receipt.receiptId}/whatsapp`)).body as ReceiptWhatsappPreview;
    const digits = digitsOf(donor.phone!);
    expect(preview.masked).toBe(true);
    expect(preview.to).toBe(`+92 ${digits.slice(2, 5)} ••• ${digits.slice(-4)}`);
    expect(JSON.stringify(preview)).not.toContain(digits.slice(5));
  });

  it("names what blocks a send: PDF pending, no usable number, voided, not configured", async () => {
    const donor = await createDonor(finance);
    const release = holdJobs();
    const issued = (await finance.post("/v1/receipts", { donationId: (await paidDonation(finance, donor)).id })).body as ReceiptIssued;
    expect((await finance.get(`/v1/receipts/${issued.receiptId}/whatsapp`)).body.blocker).toBe("pdf-pending");
    release();
    await drainJobs();

    // Seven digits pass the donor form but are no international number.
    const shortNumber = await createDonor(finance, String(randomInt(2_000_000, 9_999_999)));
    const noNumber = await readyReceipt(finance, shortNumber);
    expect((await finance.get(`/v1/receipts/${noNumber.receiptId}/whatsapp`)).body).toMatchObject({ blocker: "no-phone", to: null });

    setWhatsappSender(null);
    expect((await finance.get(`/v1/receipts/${issued.receiptId}/whatsapp`)).body).toMatchObject({
      blocker: "not-configured",
      numbers: null,
      service: null,
    });

    setWhatsappSender(fakeSender);
    await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Issued in error" });
    expect((await finance.get(`/v1/receipts/${issued.receiptId}/whatsapp`)).body.blocker).toBe("voided");
  });
});

describe("POST /v1/receipts/:id/whatsapp", () => {
  it("sends the PDF with the caption to the donor's number, records it and audits it without the number", async () => {
    const donor = await createDonor(finance);
    const receipt = await readyReceipt(finance, donor);
    const sendId = randomUUID();

    const res = await finance.post(`/v1/receipts/${receipt.receiptId}/whatsapp`, { sendId, caption: "  Thank you!  " });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ receiptId: receipt.receiptId, to: shownOf(donor.phone!) });

    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message.to).toBe(digitsOf(donor.phone!));
    expect(message.from).toBeUndefined(); // no choice made: the service's default number
    expect(message.text).toBe("Thank you!");
    expect(message.attachments).toHaveLength(1);
    const file = message.attachments[0]!;
    expect(file).toMatchObject({ type: "document", filename: `${receipt.receiptNo}.pdf` });
    expect(file.data.subarray(0, 4).toString()).toBe("%PDF");
    expect(message.idempotencyKey).toBe(`hope-receipt-${sendId}`);

    const after = (await finance.get(`/v1/receipts/${receipt.receiptId}`)).body;
    expect(after.whatsappSentAt).toBe(res.body.sentAt);
    expect(after.status).toBe("issued"); // WhatsApp does not change the email status
    expect(after.donorHasPhone).toBe(true);

    const [entry] = await query<{ new_data: Record<string, unknown> }>(
      "SELECT new_data FROM audit_log WHERE action = 'RECEIPT_WHATSAPP_SENT' AND record_id = $1",
      [receipt.receiptId],
    );
    expect(entry?.new_data).toMatchObject({ receiptNo: receipt.receiptNo, messageId: "msg-1", status: "sent", replayed: false });
    expect(JSON.stringify(entry?.new_data)).not.toContain(digitsOf(donor.phone!).slice(2));
  });

  it("asked again with the same sendId, the service does not send twice", async () => {
    const receipt = await readyReceipt(finance, await createDonor(finance));
    const body = { sendId: randomUUID(), caption: "" };
    expect((await finance.post(`/v1/receipts/${receipt.receiptId}/whatsapp`, body)).status).toBe(200);
    expect((await finance.post(`/v1/receipts/${receipt.receiptId}/whatsapp`, body)).status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("sends from the chosen number and keeps it on the receipt and in the audit log", async () => {
    const receipt = await readyReceipt(finance, await createDonor(finance));
    const url = `/v1/receipts/${receipt.receiptId}`;
    expect((await finance.get(url)).body.whatsappFrom).toBeNull();
    const res = await finance.post(`${url}/whatsapp`, { sendId: randomUUID(), caption: "", from: "HOPE_OPERATIONS" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(sent[0]!.from).toBe("HOPE_OPERATIONS");
    expect((await finance.get(url)).body.whatsappFrom).toBe("HOPE_OPERATIONS");
    const [entry] = await query<{ new_data: Record<string, unknown> }>(
      "SELECT new_data FROM audit_log WHERE action = 'RECEIPT_WHATSAPP_SENT' AND record_id = $1",
      [receipt.receiptId],
    );
    expect(entry?.new_data.from).toBe("HOPE_OPERATIONS");
  });

  it("sends nothing from a number that isn't offered, or while the list can't be read", async () => {
    const receipt = await readyReceipt(finance, await createDonor(finance));
    const send = (from: string) => finance.post(`/v1/receipts/${receipt.receiptId}/whatsapp`, { sendId: randomUUID(), caption: "", from });
    const unknown = await send("SOMEONE_ELSE");
    expect(unknown.status).toBe(422);
    expect(JSON.stringify(unknown.body)).toContain("from");
    expect((await send("")).status).toBe(422);

    setWhatsappSender({ ...fakeSender, numbers: async () => null });
    const unread = await send("HOPE_OPERATIONS");
    expect(unread.status).toBe(503);
    expect(slug(unread)).toBe("whatsapp-not-connected");
    expect(sent).toHaveLength(0);
  });

  it("refuses: 409 pending PDF or voided, 422 whatsapp-no-phone, 503 whatsapp-not-configured, 422 bad body", async () => {
    const donor = await createDonor(finance);
    const release = holdJobs();
    const issued = (await finance.post("/v1/receipts", { donationId: (await paidDonation(finance, donor)).id })).body as ReceiptIssued;
    const send = (id: string, caption = "") => finance.post(`/v1/receipts/${id}/whatsapp`, { sendId: randomUUID(), caption });
    expect((await send(issued.receiptId)).status).toBe(409);
    release();
    await drainJobs();

    const tooLong = await send(issued.receiptId, "x".repeat(1025));
    expect(tooLong.status).toBe(422);
    expect((await finance.post(`/v1/receipts/${issued.receiptId}/whatsapp`, { caption: "no id" })).status).toBe(422);

    setWhatsappSender(null);
    const off = await send(issued.receiptId);
    expect(off.status).toBe(503);
    expect(slug(off)).toBe("whatsapp-not-configured");
    setWhatsappSender(fakeSender);

    const shortNumber = await readyReceipt(finance, await createDonor(finance, String(randomInt(2_000_000, 9_999_999))));
    const noPhone = await send(shortNumber.receiptId);
    expect(noPhone.status).toBe(422);
    expect(slug(noPhone)).toBe("whatsapp-no-phone");

    await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Issued in error" });
    expect((await send(issued.receiptId)).status).toBe(409);
    expect(sent).toHaveLength(0);
  });

  it("passes on the service's answers: limit (with Retry-After), offline, failed, unconfirmed, rejected", async () => {
    const receipt = await readyReceipt(finance, await createDonor(finance));
    const send = () => finance.post(`/v1/receipts/${receipt.receiptId}/whatsapp`, { sendId: randomUUID(), caption: "" });
    const cases: [Response, number, string][] = [
      [whatix(429, { error: "Limit" }, { "retry-after": "120" }), 429, "whatsapp-limit"],
      [whatix(503, { error: "Not connected" }), 503, "whatsapp-not-connected"],
      [whatix(502, { status: "failed" }), 502, "whatsapp-failed"],
      [whatix(502, { status: "unconfirmed" }), 502, "whatsapp-unconfirmed"],
      [whatix(400, { error: "\"to\" is not a WhatsApp number" }), 422, "whatsapp-rejected"],
      [whatix(401, { error: "Unauthorized." }), 503, "whatsapp-not-configured"],
    ];
    for (const [answer, status, expected] of cases) {
      nextFailure = answer;
      const res = await send();
      expect(res.status, expected).toBe(status);
      expect(slug(res)).toBe(expected);
      if (expected === "whatsapp-limit") expect(res.headers["retry-after"]).toBe("120");
      if (expected === "whatsapp-rejected") expect(res.body.detail).toContain("is not a WhatsApp number");
    }
    expect((await finance.get(`/v1/receipts/${receipt.receiptId}`)).body.whatsappSentAt).toBeNull();
  });

  it("401 without a session, 403 without receipts:issue, 404 outside the caller's records", async () => {
    const receipt = await readyReceipt(finance, await createDonor(finance));
    const body = { sendId: randomUUID(), caption: "" };
    expect((await new Client().get(`/v1/receipts/${receipt.receiptId}/whatsapp`)).status).toBe(401);
    expect((await viewer.get(`/v1/receipts/${receipt.receiptId}/whatsapp`)).status).toBe(403);
    expect((await viewer.post(`/v1/receipts/${receipt.receiptId}/whatsapp`, body)).status).toBe(403);
    // The project manager did not record this donation.
    expect((await colleague.get(`/v1/receipts/${receipt.receiptId}/whatsapp`)).status).toBe(404);
    expect((await colleague.post(`/v1/receipts/${receipt.receiptId}/whatsapp`, body)).status).toBe(404);
    expect(sent).toHaveLength(0);
  });
});
