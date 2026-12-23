/**
 * Project managers add and update donors, donations, payments, projects and reports, issue
 * receipts, and never remove anything (owner's rules, 21 Dec 2026; migrations 0052 and 0053). Also the correction of a payment's
 * details, which everyone with payments:write may do. Runs with the real default data scope
 * ("own records"), so it also shows what the role can reach.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { Allocation, Donation, Donor, ImagePresigned, MeResponse, PaymentResult, Project, ReceiptIssued } from "@hope/shared";
import { drainJobs } from "../../src/jobs/queue";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setMailer } from "../../src/lib/mailer";
import { setStorage } from "../../src/lib/storage";
import { approveWaiting, asOperator, Client, clientFor, memoryStorage, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

let pm: Client;
let pmUser: TestUser;
let finance: Client;
let superAdmin: Client;
const { storage } = memoryStorage();

beforeAll(async () => {
  setStorage(storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  setMailer({ send: async () => undefined });
  ({ client: pm, user: pmUser } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  ({ client: superAdmin } = await clientFor("super_admin"));
});

const key = () => ({ "Idempotency-Key": randomUUID() });
const cash = (amount: string, extra: Record<string, unknown> = {}) => ({ method: "cash", amount, paymentDate: "2026-08-04", ...extra });
const newDonor = async (client = pm) => {
  const res = await client.post("/v1/donors", { phone: uniquePhone(), fullName: "Field Donor" });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donor;
};
const donate = async (extra: Record<string, unknown> = {}, client = pm) => {
  const donor = await newDonor(client);
  const res = await client.post("/v1/donations", { donorId: donor.id, donationDate: "2026-08-03", amount: "1000", ...extra }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donation;
};
const pay = async (donationId: string, body: Record<string, unknown>, client = pm) => {
  const res = await client.post(`/v1/donations/${donationId}/payments`, body, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as PaymentResult;
};
const newProject = async (extra: Record<string, unknown> = {}) =>
  (await pm.post("/v1/projects", { title: "Field project", projectType: "Solar", estimatedCost: "1000", ...extra })).body as Project;

describe("a project manager adds and updates", () => {
  it("donors, donations, payments, projects and the completion report, from start to finish", async () => {
    const donor = await newDonor();
    expect(donor.mine).toBe(true);
    expect((await pm.patch(`/v1/donors/${donor.id}`, { city: "Badin" })).body.city).toBe("Badin");

    const project = await newProject();
    expect((await pm.patch(`/v1/projects/${project.id}`, { deploymentArea: "Badin" })).status).toBe(200);

    // The donation form's Project field allocates the whole donation.
    const made = await pm.post(
      "/v1/donations",
      { donorId: donor.id, donationDate: "2026-08-03", amount: "1000", projectId: project.id, paymentMode: "installment", payment: cash("400") },
      key(),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const donation = made.body as Donation;
    expect(donation).toMatchObject({ amountPaid: "400.00", amountAllocated: "1000.00", status: "partially_paid" });
    expect((await pm.patch(`/v1/donations/${donation.id}`, { purpose: "Solar pump" })).body.purpose).toBe("Solar pump");
    expect((await pay(donation.id, cash("600"))).donation.status).toBe("paid");

    const file = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#147" } }).jpeg().toBuffer();
    const upload = (await pm.post(`/v1/projects/${project.id}/images/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "after" })).body as ImagePresigned;
    await storage.put(upload.key, file, "image/jpeg");
    await pm.post(`/v1/projects/${project.id}/images/confirm`, { key: upload.key });
    await drainJobs();
    await approveWaiting(project.id);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "completed" })).status).toBe(200);
    expect((await pm.post(`/v1/projects/${project.id}/completion-report`, { summary: "Done." })).status).toBe(202);
    await drainJobs();
    // Updating a report is generating it again.
    expect((await pm.post(`/v1/projects/${project.id}/completion-report`, { summary: "Done, corrected." })).status).toBe(202);
    await drainJobs();
    expect((await pm.get(`/v1/projects/${project.id}/completion-report`)).body.summary).toBe("Done, corrected.");
  });

  it("only their own donors and donations while the role sees own records", async () => {
    const theirs = await donate({ payment: cash("100") }, finance);
    const [payment] = (await finance.get(`/v1/donations/${theirs.id}`)).body.payments as { id: string }[];
    expect((await pm.patch(`/v1/donations/${theirs.id}`, { purpose: "x" })).status).toBe(404);
    expect((await pm.post(`/v1/donations/${theirs.id}/payments`, cash("10"), key())).status).toBe(404);
    expect((await pm.patch(`/v1/payments/${payment!.id}`, { paymentDate: "2026-08-05" })).status).toBe(404);
    expect((await pm.patch(`/v1/donors/${theirs.donorId}`, { city: "x" })).status).toBe(403);
    expect((await pm.post("/v1/receipts", { donationId: theirs.id })).status).toBe(404);
  });

  it("Finance sees all records, so it puts a project manager's mistakes right (0054)", async () => {
    const mine = await donate({ payment: cash("100") });
    const issued = (await pm.post("/v1/receipts", { donationId: mine.id })).body as ReceiptIssued;
    const [payment] = (await finance.get(`/v1/donations/${mine.id}`)).body.payments as { id: string }[];
    expect((await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Wrong amount" })).status).toBe(200);
    expect((await finance.post(`/v1/payments/${payment!.id}/reverse`, { reason: "Wrong amount" })).status).toBe(200);
    expect((await pm.get(`/v1/donations/${mine.id}`)).body).toMatchObject({ amountPaid: "0.00", receiptNo: null });
    // All records, but not other people's portals: that needs users:manage as well.
    expect((await finance.get("/v1/auth/me")).body.canImpersonate).toBeUndefined();
    expect((await finance.post(`/v1/admin/users/${pmUser.id}/impersonate`)).status).toBe(403);
  });

  it("receipts for their own donations: issue, preview, download, email and WhatsApp, and only those", async () => {
    const donor = (await pm.post("/v1/donors", { phone: uniquePhone(), fullName: "Receipt Donor", email: `r-${randomUUID()}@example.org` })).body as Donor;
    const project = await newProject();
    const made = await pm.post(
      "/v1/donations",
      { donorId: donor.id, donationDate: "2026-08-03", amount: "500", projectId: project.id, payment: cash("500") },
      key(),
    );
    const donation = made.body as Donation;
    const issued = await pm.post("/v1/receipts", { donationId: donation.id, email: true });
    expect(issued.status, JSON.stringify(issued.body)).toBe(202);
    await drainJobs();
    const { receiptId, receiptNo } = issued.body as ReceiptIssued;
    expect((await pm.get(`/v1/receipts/${receiptId}`)).body).toMatchObject({ receiptNo, amount: "500.00", donorEmail: donor.email });
    expect((await pm.get(`/v1/receipts/${receiptId}/preview`)).text).toContain(receiptNo);
    expect((await pm.get(`/v1/receipts/${receiptId}/download`)).status).toBe(302);
    expect((await pm.post(`/v1/receipts/${receiptId}/email`)).status).toBe(202);
    await drainJobs();
    expect((await pm.get(`/v1/receipts/${receiptId}/whatsapp`)).status).toBe(200);

    // Someone else's receipt does not exist for them, on any route or in the list.
    const other = await donate({ payment: cash("100") }, finance);
    const theirs = (await finance.post("/v1/receipts", { donationId: other.id })).body as ReceiptIssued;
    await drainJobs();
    for (const path of ["", "/preview", "/download", "/whatsapp"]) {
      expect((await pm.get(`/v1/receipts/${theirs.receiptId}${path}`)).status, path).toBe(404);
    }
    expect((await pm.post(`/v1/receipts/${theirs.receiptId}/email`)).status).toBe(404);
    const listed = (await pm.get("/v1/receipts?limit=100")).body.data as { id: string }[];
    expect(listed.map((r) => r.id)).toContain(receiptId);
    expect(listed.map((r) => r.id)).not.toContain(theirs.receiptId);
  });

  it("the portal is told the permissions, without any that removes", async () => {
    const { permissions } = (await pm.get("/v1/auth/me")).body as MeResponse;
    expect(permissions).toEqual(expect.arrayContaining(["donors:write", "donations:write", "payments:write", "projects:write", "allocations:write", "reports:generate", "receipts:issue"]));
    for (const denied of ["records:remove", "allocations:reduce", "payments:reverse", "receipts:void", "users:manage"]) {
      expect(permissions, denied).not.toContain(denied);
    }
  });
});

describe("a project manager removes nothing", () => {
  it("not even records they added: donors, beneficiaries, photos, shared media", async () => {
    const donation = await donate({ payment: cash("100") });
    const project = await newProject();
    const beneficiary = (await pm.post(`/v1/projects/${project.id}/beneficiaries`, { familyCount: 2 })).body as { id: string };
    const file = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#147" } }).jpeg().toBuffer();
    const photo = (await pm.post(`/v1/projects/${project.id}/images/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "before" })).body as ImagePresigned;
    await storage.put(photo.key, file, "image/jpeg");
    await pm.post(`/v1/projects/${project.id}/images/confirm`, { key: photo.key });
    const media = await pm.post(`/v1/donations/${donation.id}/media/presign`, { mimeType: "image/jpeg", bytes: file.length });
    expect(media.status).toBe(201);
    const mediaKey = (media.body as ImagePresigned).key;
    await storage.put(mediaKey, file, "image/jpeg");
    expect((await pm.post(`/v1/donations/${donation.id}/media/confirm`, { key: mediaKey })).status).toBe(202);
    await drainJobs();
    await approveWaiting(project.id);
    const [image] = (await pm.get(`/v1/projects/${project.id}/images`)).body.data as { id: string }[];
    const [shared] = (await pm.get(`/v1/donations/${donation.id}/media`)).body.data as { id: string }[];

    const paths = [
      `/v1/donors/${donation.donorId}`,
      `/v1/projects/${project.id}/beneficiaries/${beneficiary.id}`,
      `/v1/projects/${project.id}/images/${image!.id}`,
      `/v1/donations/${donation.id}/media/${shared!.id}`,
    ];
    for (const path of paths) {
      const refused = await pm.delete(path);
      expect(refused.status, path).toBe(403);
      expect(slug(refused)).toBe("forbidden");
    }
    // Everything is still there, and the same requests work for a role that may remove.
    for (const path of paths) expect((await superAdmin.delete(path)).status, path).toBe(204);
  });

  it("cannot reverse a payment, nor void a receipt, even one they issued", async () => {
    const donation = await donate();
    const { payment } = await pay(donation.id, cash("100"));
    expect((await pm.post(`/v1/payments/${payment.id}/reverse`, { reason: "Wrong amount" })).status).toBe(403);
    const issued = (await pm.post("/v1/receipts", { donationId: donation.id })).body as ReceiptIssued;
    expect((await pm.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Wrong name" })).status).toBe(403);
    expect((await pm.get(`/v1/donations/${donation.id}`)).body).toMatchObject({ amountPaid: "100.00", receiptNo: issued.receiptNo });
  });

  it("assigns and increases an allocation but never lowers it; Finance still can", async () => {
    const donation = await donate();
    const project = await newProject();
    const made = await pm.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "300" });
    expect(made.status).toBe(201);
    const url = `/v1/allocations/${(made.body as Allocation).id}`;
    expect((await pm.patch(url, { amount: "500" })).body.amount).toBe("500.00");
    expect((await pm.patch(url, { amount: "500" })).status).toBe(200);
    const refused = await pm.patch(url, { amount: "499.99" });
    expect(refused.status).toBe(403);
    expect(problem(refused).detail).toContain("not lower it");
    expect(await query("SELECT amount FROM donation_allocations WHERE id = $1", [made.body.id])).toEqual([{ amount: "500.00" }]);

    const own = await donate({}, finance);
    const theirs = (await finance.post("/v1/allocations", { donationId: own.id, projectId: project.id, amount: "300" })).body as Allocation;
    expect((await finance.patch(`/v1/allocations/${theirs.id}`, { amount: "100" })).status).toBe(200);
  });
});

describe("PATCH /v1/payments/:id corrects a payment's details", () => {
  it("changes date, Paid Via and Transaction ID; the amount and the donation stay; both versions are audited", async () => {
    const donation = await donate();
    const { payment } = await pay(donation.id, cash("400"));
    const ref = `FT-${randomUUID()}`;
    const res = await pm.patch(`/v1/payments/${payment.id}`, { method: "bank_transfer", paymentDate: "2026-08-05", transactionRef: ref });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as PaymentResult).payment).toMatchObject({ id: payment.id, amount: "400.00", method: "bank_transfer", paymentDate: "2026-08-05", transactionRef: ref });
    expect((res.body as PaymentResult).donation).toMatchObject({ amountPaid: "400.00", status: "partially_paid" });

    const audits = await query<{ actor_id: string; old_ref: string | null; new_ref: string; old_method: string }>(
      "SELECT actor_id, old_data->>'transaction_ref' AS old_ref, new_data->>'transaction_ref' AS new_ref, old_data->>'method' AS old_method FROM audit_log WHERE table_name = 'payments' AND record_id = $1 AND action = 'UPDATE'",
      [payment.id],
    );
    expect(audits).toEqual([{ actor_id: pmUser.id, old_ref: null, new_ref: ref, old_method: "cash" }]);

    // An empty Transaction ID clears it; sending the same values changes and audits nothing.
    expect(((await pm.patch(`/v1/payments/${payment.id}`, { transactionRef: "" })).body as PaymentResult).payment.transactionRef).toBeNull();
    expect((await pm.patch(`/v1/payments/${payment.id}`, { paymentDate: "2026-08-05" })).status).toBe(200);
    expect(await query("SELECT 1 FROM audit_log WHERE table_name = 'payments' AND record_id = $1 AND action = 'UPDATE'", [payment.id])).toHaveLength(2);
  });

  it("refuses an amount outright, instead of ignoring it", async () => {
    const donation = await donate();
    const { payment } = await pay(donation.id, cash("400"));
    const refused = await superAdmin.patch(`/v1/payments/${payment.id}`, { amount: "500", paymentDate: "2026-08-05" });
    expect(refused.status).toBe(422);
    expect(problem(refused).errors?.[0]).toMatchObject({ path: "amount", message: expect.stringContaining("cannot be changed") as string });
    expect(await query("SELECT amount, payment_date::text AS d FROM payments WHERE id = $1", [payment.id])).toEqual([{ amount: "400.00", d: "2026-08-04" }]);
    expect((await pm.patch(`/v1/payments/${payment.id}`, {})).status).toBe(422);
  });

  it("applies the rules of a new payment to what changes", async () => {
    const donation = await donate();
    const ref = `FT-${randomUUID()}`;
    await pay(donation.id, cash("100", { method: "bank_transfer", transactionRef: ref }));
    const { payment } = await pay(donation.id, cash("100", { method: "bank_transfer" }));
    const url = `/v1/payments/${payment.id}`;
    const future = await pm.patch(url, { paymentDate: "2099-01-01" });
    expect(future.status).toBe(422);
    expect(problem(future).errors?.[0]?.path).toBe("paymentDate");
    expect((await pm.patch(url, { method: "bitcoin" })).status).toBe(422);
    const duplicate = await pm.patch(url, { transactionRef: ref });
    expect(duplicate.status).toBe(409);
    expect(problem(duplicate).errors?.[0]?.path).toBe("transactionRef");
    expect((await superAdmin.patch(`/v1/payments/${randomUUID()}`, { paymentDate: "2026-08-05" })).status).toBe(404);
  });

  it("a payment through a Paid Via that was switched off since can still have its date corrected", async () => {
    const code = `old_way_${randomUUID().slice(0, 6)}`;
    await asOperator((db) => db.query("INSERT INTO app.payment_methods (code, label, is_active) VALUES ($1, 'Old way', false)", [code]));
    const donation = await donate();
    const { payment } = await pay(donation.id, cash("100"));
    await query("UPDATE payments SET method = $2 WHERE id = $1", [payment.id, code]);
    expect((await pm.patch(`/v1/payments/${payment.id}`, { method: code, paymentDate: "2026-08-05" })).status).toBe(200);
    // Moving another payment onto the switched-off entry is refused.
    const other = await pay(donation.id, cash("100"));
    expect((await pm.patch(`/v1/payments/${other.payment.id}`, { method: code })).status).toBe(422);
  });

  it("is refused while the receipt is active and after a reversal", async () => {
    const donation = await donate();
    const { payment } = await pay(donation.id, cash("100"));
    const url = `/v1/payments/${payment.id}`;
    const issued = (await superAdmin.post("/v1/receipts", { donationId: donation.id })).body as ReceiptIssued;
    const refused = await pm.patch(url, { paymentDate: "2026-08-05" });
    expect(refused.status).toBe(409);
    expect(problem(refused).detail).toContain(issued.receiptNo);

    expect((await superAdmin.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Wrong date" })).status).toBe(200);
    expect((await pm.patch(url, { paymentDate: "2026-08-05" })).status).toBe(200);
    expect((await superAdmin.post(`/v1/payments/${payment.id}/reverse`, { reason: "Bounced" })).status).toBe(200);
    expect((await pm.patch(url, { paymentDate: "2026-08-06" })).status).toBe(409);
  });
});
