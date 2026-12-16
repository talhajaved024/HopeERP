/** Build plan M5.3–M5.5 — receipts: numbering, one active per donation, void, PDF job, email job. */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Donation, Donor, JobStatus, Receipt, ReceiptIssued } from "@hope/shared";
import { drainJobs, holdJobs } from "../../src/jobs/queue";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { sha256 } from "../../src/lib/crypto";
import { setMailer, type Mail } from "../../src/lib/mailer";
import { setStorage, type ObjectStorage } from "../../src/lib/storage";
import { formatReceiptPhone } from "../../src/modules/receipts/document";
import { Client, clientFor, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

let finance: Client;
let financeUser: TestUser;
let otherFinance: Client;
let pm: Client;
let viewer: Client;

const objects = new Map<string, { body: Buffer; contentType: string }>();
const outbox: Mail[] = [];
let failStorageOnce = false;

const memoryStorage: ObjectStorage = {
  async put(key, body, contentType) {
    if (failStorageOnce) {
      failStorageOnce = false;
      throw new Error("storage is briefly unavailable");
    }
    objects.set(key, { body, contentType });
  },
  async get(key) {
    const object = objects.get(key);
    if (!object) throw new Error(`no object ${key}`);
    return object.body;
  },
  async remove(key) {
    objects.delete(key);
  },
  async presignedPutUrl(key) {
    return `https://storage.test/${key}?put=1`;
  },
  async signedGetUrl(key, expiresSeconds, options) {
    return `https://storage.test/${key}?expires=${expiresSeconds}&name=${options?.downloadName ?? ""}`;
  },
};

beforeAll(async () => {
  setStorage(memoryStorage);
  // No browser in this suite: the "PDF" is the HTML it would have been rendered from.
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  setMailer({ send: async (mail) => void outbox.push(mail) });
  ({ client: finance, user: financeUser } = await clientFor("finance"));
  ({ client: otherFinance } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: viewer } = await clientFor("viewer"));
});

beforeEach(() => {
  outbox.length = 0;
});

async function createDonor(overrides: Record<string, unknown> = {}): Promise<Donor> {
  const res = await finance.post("/v1/donors", {
    fullName: "Receipt Donor",
    phone: uniquePhone(),
    email: `receipt-${randomUUID()}@example.org`,
    city: "Lahore",
    country: "PK",
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donor;
}

async function createDonation(donor: Donor, amount: string, paid?: string): Promise<Donation> {
  const res = await finance.post(
    "/v1/donations",
    {
      donorId: donor.id,
      donationDate: "2026-08-03",
      amount,
      purpose: "Winter relief",
      ...(paid
        ? { payment: { method: "bank_transfer", amount: paid, paymentDate: "2026-08-04", transactionRef: `TX-${randomUUID()}` } }
        : {}),
    },
    { "Idempotency-Key": randomUUID() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donation;
}

async function issue(donationId: string, email = false): Promise<ReceiptIssued> {
  const res = await finance.post("/v1/receipts", { donationId, email });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  return res.body as ReceiptIssued;
}

const receiptNumber = (receiptNo: string) => Number(receiptNo.split("-")[2]);

describe("POST /v1/receipts", () => {
  it("issues for the amount paid, queues the PDF, stores it privately and records its hash", async () => {
    const donor = await createDonor({ fullName: `Ayesha <b>Khan</b>` });
    const donation = await createDonation(donor, "100000", "40000");

    const release = holdJobs();
    const issued = await issue(donation.id);
    expect(issued.receiptNo).toMatch(new RegExp(`^RCPT-${new Date().getFullYear()}-\\d{6}$`));

    const before = await finance.get(`/v1/receipts/${issued.receiptId}`);
    expect((await finance.get(`/v1/jobs/${issued.jobId}`)).body).toMatchObject({ state: "waiting", progress: 0 });
    release();
    expect(before.body as Receipt).toMatchObject({
      receiptNo: issued.receiptNo,
      donationId: donation.id,
      amount: "40000.00",
      currency: "PKR",
      status: "issued",
      pdfReady: false,
    });

    await drainJobs();
    const job = await finance.get(`/v1/jobs/${issued.jobId}`);
    expect(job.status).toBe(200);
    expect(job.body as JobStatus).toMatchObject({
      id: issued.jobId,
      state: "completed",
      progress: 100,
      result: { receiptId: issued.receiptId },
    });

    const key = `receipts/${new Date().getFullYear()}/${issued.receiptNo}.pdf`;
    const stored = objects.get(key);
    expect(stored?.contentType).toBe("application/pdf");
    const html = stored!.body.toString("utf8");
    expect(html).toContain(issued.receiptNo);
    // The club's paper layout (owner's sample, 16 Dec 2026).
    expect(html).toContain("Donation Amount (PKR):</td><td>40,000</td>");
    expect(html).toContain("Bank transfer");
    expect(html).toContain("<td>Pakistan</td>");
    expect(html).toContain("<td>Lahore</td>");
    expect(html).toContain(`<td>${formatReceiptPhone(donor.phone)}</td>`);
    expect(html).toMatch(/Received By: <b>Test finance/); // the donation's representative
    expect(html).toContain("data:image/svg+xml;base64,"); // the stamp
    expect(html).toContain("Signature/Stamp");
    // Donor-supplied text is escaped, never markup.
    expect(html).toContain("Ayesha &lt;b&gt;Khan&lt;/b&gt;");
    expect(html).not.toContain("<b>Khan</b>");

    const [row] = await query<{ hash: string; issued_by: string }>(
      "SELECT encode(sha256, 'hex') AS hash, issued_by FROM receipts WHERE id = $1",
      [issued.receiptId],
    );
    expect(row).toEqual({ hash: sha256(stored!.body).toString("hex"), issued_by: financeUser.id });
    expect((await finance.get(`/v1/receipts/${issued.receiptId}`)).body.pdfReady).toBe(true);
    expect(outbox).toHaveLength(0);
  });

  it("numbers receipts consecutively", async () => {
    const donor = await createDonor();
    const first = await issue((await createDonation(donor, "500", "500")).id);
    const second = await issue((await createDonation(donor, "500", "500")).id);
    expect(receiptNumber(second.receiptNo)).toBe(receiptNumber(first.receiptNo) + 1);
    await drainJobs();
  });

  it("422 donation-unpaid when nothing has been paid — and no number is consumed", async () => {
    const donor = await createDonor();
    const unpaid = await createDonation(donor, "1000");
    const before = await issue((await createDonation(donor, "10", "10")).id);

    const res = await finance.post("/v1/receipts", { donationId: unpaid.id });
    expect(res.status).toBe(422);
    expect(slug(res)).toBe("donation-unpaid");

    const after = await issue((await createDonation(donor, "10", "10")).id);
    expect(receiptNumber(after.receiptNo)).toBe(receiptNumber(before.receiptNo) + 1);
    await drainJobs();
  });

  it("409 for a second active receipt on the same donation — and the number is not consumed", async () => {
    const donor = await createDonor();
    const donation = await createDonation(donor, "1000", "1000");
    const first = await issue(donation.id);

    const again = await finance.post("/v1/receipts", { donationId: donation.id });
    expect(again.status).toBe(409);
    expect(problem(again).errors).toEqual([
      { path: "donationId", message: "This donation already has an active receipt" },
    ]);

    const next = await issue((await createDonation(donor, "10", "10")).id);
    expect(receiptNumber(next.receiptNo)).toBe(receiptNumber(first.receiptNo) + 1);
    await drainJobs();
  });

  it("422 for an unknown donation or a malformed body; 422 when emailing a donor without an email", async () => {
    expect((await finance.post("/v1/receipts", { donationId: randomUUID() })).status).toBe(422);
    expect((await finance.post("/v1/receipts", { donationId: "nope" })).status).toBe(422);
    expect((await finance.post("/v1/receipts", { donationId: randomUUID(), email: "yes" })).status).toBe(422);

    const noEmail = await createDonor({ email: "" });
    const donation = await createDonation(noEmail, "100", "100");
    const res = await finance.post("/v1/receipts", { donationId: donation.id, email: true });
    expect(res.status).toBe(422);
    expect(problem(res).errors?.[0]?.path).toBe("email");
  });

  it("401 without a session; 403 for roles without receipts:issue", async () => {
    const donor = await createDonor();
    const donation = await createDonation(donor, "100", "100");
    expect((await new Client().get("/v1/receipts")).status).toBe(401);
    for (const client of [pm, viewer]) {
      expect((await client.post("/v1/receipts", { donationId: donation.id })).status).toBe(403);
      expect((await client.get("/v1/receipts")).status).toBe(403);
    }
  });

  it("retries the PDF job when storage fails once", async () => {
    const donor = await createDonor();
    const issued = await issue((await createDonation(donor, "100", "100")).id);
    failStorageOnce = true;
    await drainJobs();
    expect((await finance.get(`/v1/jobs/${issued.jobId}`)).body.state).toBe("completed");
    expect((await finance.get(`/v1/receipts/${issued.receiptId}`)).body.pdfReady).toBe(true);
  });
});

describe("email", () => {
  it("issue with email:true sends the PDF to the donor and marks the receipt emailed", async () => {
    const donor = await createDonor();
    const issued = await issue((await createDonation(donor, "2500", "2500")).id, true);
    await drainJobs();

    expect(outbox).toHaveLength(1);
    const mail = outbox[0]!;
    expect(mail.to).toBe(donor.email);
    expect(mail.subject).toContain(issued.receiptNo);
    expect(mail.text).toContain("PKR 2,500.00");
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments![0]).toMatchObject({
      filename: `${issued.receiptNo}.pdf`,
      contentType: "application/pdf",
    });
    expect((await finance.get(`/v1/receipts/${issued.receiptId}`)).body.status).toBe("emailed");
  });

  it("POST /:id/email queues a send; 409 while the PDF is pending or after a void", async () => {
    const donor = await createDonor();
    const release = holdJobs();
    const issued = await issue((await createDonation(donor, "300", "300")).id);

    const tooEarly = await finance.post(`/v1/receipts/${issued.receiptId}/email`);
    expect(tooEarly.status).toBe(409);
    release();
    await drainJobs();

    const sent = await finance.post(`/v1/receipts/${issued.receiptId}/email`);
    expect(sent.status).toBe(202);
    await drainJobs();
    expect(outbox).toHaveLength(1);
    expect((await finance.get(`/v1/jobs/${sent.body.jobId}`)).body).toMatchObject({
      state: "completed",
      result: { sent: true },
    });

    await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Issued in error" });
    const afterVoid = await finance.post(`/v1/receipts/${issued.receiptId}/email`);
    expect(afterVoid.status).toBe(409);
    expect(outbox).toHaveLength(1);
  });

  it("a receipt voided while its email waits in the queue is not sent", async () => {
    const donor = await createDonor();
    const issued = await issue((await createDonation(donor, "300", "300")).id);
    await drainJobs();

    const release = holdJobs();
    const queued = await finance.post(`/v1/receipts/${issued.receiptId}/email`);
    expect(queued.status).toBe(202);
    // Voided before the job gets its turn.
    expect((await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Raced" })).status).toBe(200);
    release();
    await drainJobs();
    expect(outbox).toHaveLength(0);
    expect((await finance.get(`/v1/jobs/${queued.body.jobId}`)).body.result).toEqual({ sent: false, reason: "voided" });
  });
});

describe("POST /v1/receipts/:id/void", () => {
  it("requires a reason, keeps the row, and lets a new receipt be issued with the next number", async () => {
    const donor = await createDonor();
    const donation = await createDonation(donor, "1000", "600");
    const first = await issue(donation.id);
    await drainJobs();
    const url = `/v1/receipts/${first.receiptId}/void`;

    const noReason = await finance.post(url, {});
    expect(noReason.status).toBe(422);
    expect(problem(noReason).errors?.[0]?.path).toBe("reason");
    expect((await finance.post(url, { reason: "  " })).status).toBe(422);

    const voided = await finance.post(url, { reason: "Wrong amount" });
    expect(voided.status).toBe(200);
    expect(voided.body as Receipt).toMatchObject({ status: "voided", voidedReason: "Wrong amount" });
    expect((await finance.post(url, { reason: "Again" })).status).toBe(409);

    const reissued = await issue(donation.id);
    expect(receiptNumber(reissued.receiptNo)).toBeGreaterThan(receiptNumber(first.receiptNo));
    await drainJobs();

    const list = await finance.get(`/v1/receipts?donationId=${donation.id}`);
    expect((list.body.data as Receipt[]).map((r) => r.status)).toEqual(["issued", "voided"]);
    const onlyVoided = await finance.get(`/v1/receipts?donationId=${donation.id}&status=voided`);
    expect(onlyVoided.body.data).toHaveLength(1);

    const audit = await query<{ action: string }>(
      "SELECT action FROM audit_log WHERE table_name = 'receipts' AND record_id = $1 ORDER BY id",
      [first.receiptId],
    );
    expect(audit.map((a) => a.action)).toEqual(["INSERT", "UPDATE", "UPDATE"]);
    await expect(query("DELETE FROM receipts WHERE id = $1", [first.receiptId])).rejects.toThrow(/permission denied/);
  });

  it("404 for an unknown receipt; 403 without receipts:void", async () => {
    expect((await finance.post(`/v1/receipts/${randomUUID()}/void`, { reason: "Nope" })).status).toBe(404);
    const donor = await createDonor();
    const issued = await issue((await createDonation(donor, "50", "50")).id);
    await drainJobs();
    expect((await viewer.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Nope" })).status).toBe(403);
  });
});

describe("download and preview", () => {
  it("302 to a 60-second signed URL once the PDF exists; never for a voided receipt", async () => {
    const donor = await createDonor();
    const release = holdJobs();
    const issued = await issue((await createDonation(donor, "750", "750")).id);
    const url = `/v1/receipts/${issued.receiptId}/download`;

    expect((await finance.get(url)).status).toBe(409);
    release();
    await drainJobs();

    const res = await finance.get(url);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      `https://storage.test/receipts/${new Date().getFullYear()}/${issued.receiptNo}.pdf?expires=60&name=${issued.receiptNo}.pdf`,
    );
    expect(res.headers["cache-control"]).toBe("no-store");

    await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Duplicate" });
    expect((await finance.get(url)).status).toBe(409);
    expect((await viewer.get(url)).status).toBe(403);
    expect((await finance.get(`/v1/receipts/${randomUUID()}/download`)).status).toBe(404);
  });

  it("previews the same HTML under a locked-down policy, with a VOID banner once voided", async () => {
    const donor = await createDonor({ fullName: "Preview <i>Person</i>" });
    const issued = await issue((await createDonation(donor, "750", "750")).id);
    const url = `/v1/receipts/${issued.receiptId}/preview`;

    const res = await finance.get(url);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["content-security-policy"]).toContain("sandbox");
    expect(res.text).toContain(issued.receiptNo);
    expect(res.text).toContain("Preview &lt;i&gt;Person&lt;/i&gt;");
    expect(res.text).not.toContain("has been voided and is not valid");

    await drainJobs();
    await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Typo <script>" });
    const voided = await finance.get(url);
    expect(voided.text).toContain("has been voided and is not valid");
    expect(voided.text).toContain(">VOID<");
    expect(voided.text).toContain("Typo &lt;script&gt;");
    expect((await pm.get(url)).status).toBe(403);
  });
});

describe("GET /v1/jobs/:id", () => {
  it("is visible only to the user who started the job", async () => {
    const donor = await createDonor();
    const issued = await issue((await createDonation(donor, "90", "90")).id);
    await drainJobs();

    expect((await finance.get(`/v1/jobs/${issued.jobId}`)).status).toBe(200);
    const other = await otherFinance.get(`/v1/jobs/${issued.jobId}`);
    expect(other.status).toBe(404);
    expect(slug(other)).toBe("not-found");
    expect((await finance.get(`/v1/jobs/receipts.${randomUUID()}`)).status).toBe(404);
    expect((await finance.get("/v1/jobs/not a job id")).status).toBe(422);
    expect((await new Client().get(`/v1/jobs/${issued.jobId}`)).status).toBe(401);
  });
});
