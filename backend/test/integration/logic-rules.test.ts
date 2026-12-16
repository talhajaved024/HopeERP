/**
 * Logic test (29 Nov 2026): the rules that hold ACROSS modules. Each module's own limits are
 * tested in its own file; this file checks that one screen cannot undo what another guarantees.
 *
 *   money     paid ≤ donation, allocated ≤ donation, a donation never drops below either
 *   receipts  an active receipt always matches money that is still paid
 *   projects  Funded and Completed keep the allocations that earned them the status
 *   lookups   a switched-off entry takes nothing new
 *   records   nothing financial is deleted; a reversal frees the Transaction ID
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donation, Donor, PaymentResult, Project, Receipt, ReceiptIssued } from "@hope/shared";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setMailer } from "../../src/lib/mailer";
import { setStorage } from "../../src/lib/storage";
import { seeAllRecordsInThisFile, Client, clientFor, completedProject, fundProject, memoryStorage, problem, query, slug, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let finance: Client;
let pm: Client;
let admin: Client;

beforeAll(async () => {
  setStorage(memoryStorage().storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  setMailer({ send: async () => undefined });
  ({ client: finance } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: admin } = await clientFor("admin"));
});

const key = () => ({ "Idempotency-Key": randomUUID() });
const cash = (amount: string, extra: Record<string, unknown> = {}) => ({ method: "cash", amount, paymentDate: "2026-08-04", ...extra });
const newDonor = async () => (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Rules Donor" })).body as Donor;
const donate = (donorId: string, amount: string, extra: Record<string, unknown> = {}) =>
  finance.post("/v1/donations", { donorId, donationDate: "2026-08-03", amount, ...extra }, key());
const pay = (donationId: string, body: Record<string, unknown>) => finance.post(`/v1/donations/${donationId}/payments`, body, key());
const reverse = (paymentId: string, reason = "Recorded by mistake") => finance.post(`/v1/payments/${paymentId}/reverse`, { reason });
const newProject = async (extra: Record<string, unknown> = {}) =>
  (await pm.post("/v1/projects", { title: "Rules project", projectType: "Solar", ...extra })).body as Project;
const donationNow = async (id: string) => (await finance.get(`/v1/donations/${id}`)).body as Donation;
const projectNow = async (id: string) => (await finance.get(`/v1/projects/${id}`)).body as Project;

describe("a receipt always matches money that is still paid", () => {
  it("a payment cannot be reversed while the donation's receipt is active; voiding the receipt allows it", async () => {
    const donation = (await donate((await newDonor()).id, "1000", { payment: cash("400") })).body as Donation;
    const issued = (await finance.post("/v1/receipts", { donationId: donation.id })).body as ReceiptIssued;
    const [payment] = (await finance.get(`/v1/payments?donationId=${donation.id}`)).body.data as { id: string }[];

    const refused = await reverse(payment!.id);
    expect(refused.status).toBe(409);
    expect(problem(refused).detail).toContain(issued.receiptNo);
    expect(problem(refused).detail).toContain("Void the receipt first");
    // Nothing changed: the money is still paid and the receipt still stands.
    expect(await donationNow(donation.id)).toMatchObject({ amountPaid: "400.00", status: "partially_paid", receiptNo: issued.receiptNo });

    expect((await finance.post(`/v1/receipts/${issued.receiptId}/void`, { reason: "Payment bounced" })).status).toBe(200);
    expect((await reverse(payment!.id)).status).toBe(200);
    expect(await donationNow(donation.id)).toMatchObject({ amountPaid: "0.00", status: "pending", receiptNo: null });
    expect(((await finance.get(`/v1/receipts/${issued.receiptId}`)).body as Receipt).status).toBe("voided");
  });

  it("no receipt for a donation whose payments were all reversed", async () => {
    const donation = (await donate((await newDonor()).id, "500", { payment: cash("500") })).body as Donation;
    const [payment] = (await finance.get(`/v1/payments?donationId=${donation.id}`)).body.data as { id: string }[];
    expect((await reverse(payment!.id)).status).toBe(200);
    const refused = await finance.post("/v1/receipts", { donationId: donation.id });
    expect(refused.status).toBe(422);
    expect(slug(refused)).toBe("donation-unpaid");
  });

  it("a later payment does not get a second receipt while the first one stands", async () => {
    const donation = (await donate((await newDonor()).id, "1000", { payment: cash("400") })).body as Donation;
    expect((await finance.post("/v1/receipts", { donationId: donation.id })).status).toBe(202);
    expect((await pay(donation.id, cash("600"))).status).toBe(201);
    expect((await finance.post("/v1/receipts", { donationId: donation.id })).status).toBe(409);
  });
});

describe("a Transaction ID belongs to one payment that is not reversed", () => {
  it("is refused twice, and is free again once the first payment is reversed", async () => {
    const donor = await newDonor();
    const wrong = (await donate(donor.id, "1000")).body as Donation;
    const right = (await donate(donor.id, "1000")).body as Donation;
    const ref = `FT-${randomUUID()}`;
    const body = cash("300", { method: "bank_transfer", transactionRef: ref });

    const first = (await pay(wrong.id, body)).body as PaymentResult;
    expect((await pay(right.id, body)).status).toBe(409);

    expect((await reverse(first.payment.id, "Recorded against the wrong donation")).status).toBe(200);
    expect((await pay(right.id, body)).status).toBe(201);
    // Still one at a time: the same ID again is a duplicate of the new payment.
    expect((await pay(wrong.id, body)).status).toBe(409);
    expect((await reverse(first.payment.id)).status).toBe(409);

    expect(await donationNow(wrong.id)).toMatchObject({ amountPaid: "0.00", status: "pending" });
    expect(await donationNow(right.id)).toMatchObject({ amountPaid: "300.00", status: "partially_paid" });
    // Both rows are kept: a reversal never deletes.
    const rows = await query<{ is_reversed: boolean }>("SELECT is_reversed FROM payments WHERE transaction_ref = $1 ORDER BY created_at", [ref]);
    expect(rows.map((r) => r.is_reversed)).toEqual([true, false]);
  });
});

describe("payment mode agrees with the payment", () => {
  it("Full payment needs a first payment equal to the donation", async () => {
    const donor = await newDonor();
    for (const body of [{ paymentMode: "full" }, { paymentMode: "full", payment: cash("999.99") }]) {
      const refused = await donate(donor.id, "1000", body);
      expect(refused.status, JSON.stringify(body)).toBe(422);
      expect(problem(refused).errors?.[0]?.path).toBe("paymentMode");
    }
    const ok = await donate(donor.id, "1000", { paymentMode: "full", payment: cash("1000.00") });
    expect(ok.body).toMatchObject({ paymentMode: "full", status: "paid", amountRemaining: "0.00" });
  });

  it("Installment needs a first payment smaller than the donation", async () => {
    const donor = await newDonor();
    for (const body of [{ paymentMode: "installment" }, { paymentMode: "installment", payment: cash("1000") }]) {
      const refused = await donate(donor.id, "1000", body);
      expect(refused.status, JSON.stringify(body)).toBe(422);
      expect(problem(refused).errors?.[0]?.path).toBe("paymentMode");
    }
    const ok = await donate(donor.id, "1000", { paymentMode: "installment", payment: cash("250") });
    expect(ok.body).toMatchObject({ paymentMode: "installment", status: "partially_paid", amountRemaining: "750.00" });
    // Nothing was saved by the refused attempts.
    expect((await finance.get(`/v1/donations?donorId=${donor.id}`)).body.data).toHaveLength(1);
  });

  it("a pledge has no payment mode; a donation can be marked Full payment only once it is paid", async () => {
    const pledge = (await donate((await newDonor()).id, "1000")).body as Donation;
    expect(pledge).toMatchObject({ paymentMode: null, status: "pending" });
    const early = await finance.patch(`/v1/donations/${pledge.id}`, { paymentMode: "full" });
    expect(early.status).toBe(422);
    expect(problem(early).errors?.[0]?.path).toBe("paymentMode");
    expect((await finance.patch(`/v1/donations/${pledge.id}`, { paymentMode: "installment" })).status).toBe(200);
    await pay(pledge.id, cash("1000"));
    expect((await finance.patch(`/v1/donations/${pledge.id}`, { paymentMode: "full" })).body.paymentMode).toBe("full");
  });
});

describe("a payment is money already received, through a way that is in use", () => {
  it("refuses a date of payment in the future, alone or with a new donation", async () => {
    const donor = await newDonor();
    const donation = (await donate(donor.id, "1000")).body as Donation;
    const future = await pay(donation.id, cash("10", { paymentDate: "2099-01-01" }));
    expect(future.status).toBe(422);
    expect(problem(future).errors).toEqual([{ path: "paymentDate", message: "The date of payment cannot be in the future" }]);
    const withDonation = await donate(donor.id, "10", { payment: cash("10", { paymentDate: "2099-01-01" }) });
    expect(withDonation.status).toBe(422);
    expect(problem(withDonation).errors?.[0]?.path).toBe("payment.paymentDate");
    // Today is fine, and so is a payment made before the donation was written down.
    const today = new Date().toISOString().slice(0, 10);
    expect((await pay(donation.id, cash("10", { paymentDate: today }))).status).toBe(201);
    expect((await pay(donation.id, cash("10", { paymentDate: "2026-07-01" }))).status).toBe(201);
  });

  it("a switched-off Paid Via entry takes no new payments but stays on the old ones", async () => {
    const label = `Closed account ${randomUUID().slice(0, 8)}`;
    const entry = (await admin.post("/v1/admin/lookups/payment_methods", { label })).body as { code: string };
    const donor = await newDonor();
    const donation = (await donate(donor.id, "1000")).body as Donation;
    expect((await pay(donation.id, cash("100", { method: entry.code }))).status).toBe(201);

    expect((await admin.patch(`/v1/admin/lookups/payment_methods/${entry.code}`, { isActive: false })).status).toBe(200);
    const refused = await pay(donation.id, cash("100", { method: entry.code }));
    expect(refused.status).toBe(422);
    expect(problem(refused).errors?.[0]).toEqual({ path: "method", message: "Choose a payment method from the list" });
    expect((await donate(donor.id, "50", { payment: cash("50", { method: entry.code }) })).status).toBe(422);
    expect((await pay(donation.id, cash("100", { method: "no_such_method" }))).status).toBe(422);
    // The earlier payment keeps its Paid Via.
    expect(await donationNow(donation.id)).toMatchObject({ amountPaid: "100.00", paidVia: entry.code });
  });

  it("a switched-off Source takes no new donations", async () => {
    const entry = (await admin.post("/v1/admin/lookups/donation_sources", { label: `Old channel ${randomUUID().slice(0, 8)}` })).body as { code: string };
    const donor = await newDonor();
    expect((await donate(donor.id, "10", { source: entry.code })).status).toBe(201);
    await admin.patch(`/v1/admin/lookups/donation_sources/${entry.code}`, { isActive: false });
    expect((await donate(donor.id, "10", { source: entry.code })).status).toBe(422);
  });
});

describe("a donation never drops below what was done with it", () => {
  it("not below what is paid, and not below what is allocated", async () => {
    const donation = (await donate((await newDonor()).id, "1000", { payment: cash("300") })).body as Donation;
    const project = await newProject();
    expect((await finance.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "700" })).status).toBe(201);

    const belowAllocated = await finance.patch(`/v1/donations/${donation.id}`, { amount: "699.99" });
    expect(belowAllocated.status).toBe(422);
    expect(problem(belowAllocated).errors?.[0]?.message).toContain("already allocated (700.00)");
    expect((await finance.patch(`/v1/donations/${donation.id}`, { amount: "700" })).status).toBe(200);
    // The currency and the donor of a donation cannot be changed at all.
    expect((await finance.patch(`/v1/donations/${donation.id}`, { currency: "USD" })).status).toBe(422);
    expect((await finance.patch(`/v1/donations/${donation.id}`, { donorId: (await newDonor()).id })).status).toBe(422);
    expect(await donationNow(donation.id)).toMatchObject({ amount: "700.00", currency: "PKR", amountPaid: "300.00", amountUnallocated: "0.00" });
  });
});

describe("a Funded or Completed project keeps the money that earned it the status", () => {
  const allocate = async (projectId: string, amount: string) => {
    const donation = (await donate((await newDonor()).id, amount)).body as Donation;
    const res = await finance.post("/v1/allocations", { donationId: donation.id, projectId, amount });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { allocationId: res.body.id as string, donationId: donation.id };
  };
  const lower = (allocationId: string, amount: string) => finance.patch(`/v1/allocations/${allocationId}`, { amount });

  it("a completed project's allocations cannot go below its estimated cost", async () => {
    const project = await newProject({ estimatedCost: "1000" });
    const { allocationId, donationId } = await allocate(project.id, "1200");
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "completed" })).status).toBe(200);

    // Down to the estimate is fine; one paisa below is not.
    expect((await lower(allocationId, "1000")).status).toBe(200);
    const refused = await lower(allocationId, "999.99");
    expect(refused.status).toBe(422);
    expect(slug(refused)).toBe("project-needs-funds");
    expect(problem(refused).errors?.[0]?.path).toBe("amount");
    expect(problem(refused).detail).toContain("Completed");
    expect(problem(refused).detail).toContain("1000.00");
    // Nor by shrinking the donation behind it.
    expect((await finance.patch(`/v1/donations/${donationId}`, { amount: "500" })).status).toBe(422);
    expect(await projectNow(project.id)).toMatchObject({ status: "completed", allocated: "1000.00", fundingGap: "0.00" });
  });

  it("a funded project too; moving it back to Planned releases the money, and it cannot be Funded again without it", async () => {
    const project = await newProject({ estimatedCost: "1000" });
    const { allocationId } = await allocate(project.id, "1000");
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "funded" })).status).toBe(200);
    const refused = await lower(allocationId, "1");
    expect(slug(refused)).toBe("project-needs-funds");
    expect(problem(refused).detail).toContain("Funded");

    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "planned" })).status).toBe(200);
    expect((await lower(allocationId, "1")).status).toBe(200);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "funded" })).status).toBe(422);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "completed" })).status).toBe(422);
    expect((await projectNow(project.id)).status).toBe("planned");
  });

  it("a project completed below its estimate, with a reason, cannot lose any more", async () => {
    const project = await newProject({ estimatedCost: "1000" });
    const { allocationId } = await allocate(project.id, "600");
    const done = await pm.patch(`/v1/projects/${project.id}`, { status: "completed", completionReason: "The well was finished for 600; nothing more is owed." });
    expect(done.status).toBe(200);
    expect(slug(await lower(allocationId, "599.99"))).toBe("project-needs-funds");
    expect(await projectNow(project.id)).toMatchObject({ status: "completed", allocated: "600.00" });
  });

  it("other allocations of the same project count: only the total matters", async () => {
    const project = await newProject({ estimatedCost: "1000" });
    const a = await allocate(project.id, "800");
    const b = await allocate(project.id, "500");
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "funded" })).status).toBe(200);
    expect((await lower(a.allocationId, "500")).status).toBe(200); // 1,000 left
    expect((await lower(b.allocationId, "499.99")).status).toBe(422);
    expect((await projectNow(project.id)).allocated).toBe("1000.00");
  });

  it("planned, in progress and cancelled projects can still give money back", async () => {
    const project = await newProject({ estimatedCost: "1000" });
    const { allocationId } = await allocate(project.id, "1000");
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "in_progress" })).status).toBe(200);
    expect((await lower(allocationId, "400")).status).toBe(200);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "cancelled" })).status).toBe(200);
    expect((await lower(allocationId, "0.01")).status).toBe(200);
    // Never to nothing, never deleted, and a closed project takes no new money.
    expect((await lower(allocationId, "0")).status).toBe(422);
    expect((await finance.delete(`/v1/allocations/${allocationId}`)).status).toBe(404);
    expect(slug(await lower(allocationId, "5"))).toBe("project-closed");
  });

  it("a completed project takes no new donations, from any screen", async () => {
    const project = await completedProject(pm, finance);
    const donor = await newDonor();
    const donation = (await donate(donor.id, "100")).body as Donation;
    expect(slug(await finance.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "100" }))).toBe("project-closed");
    expect(slug(await donate(donor.id, "100", { projectId: project.id }))).toBe("project-closed");
  });
});

describe("nothing financial disappears", () => {
  it("no route deletes a donation, payment, allocation or receipt", async () => {
    const donation = (await donate((await newDonor()).id, "100", { payment: cash("100") })).body as Donation;
    const [payment] = (await finance.get(`/v1/payments?donationId=${donation.id}`)).body.data as { id: string }[];
    const receipt = (await finance.post("/v1/receipts", { donationId: donation.id })).body as ReceiptIssued;
    for (const path of [`/v1/donations/${donation.id}`, `/v1/payments/${payment!.id}`, `/v1/receipts/${receipt.receiptId}`]) {
      expect((await admin.delete(path)).status, path).toBe(404);
    }
    expect((await donationNow(donation.id)).status).toBe("paid");
  });

  it("removing a donor hides the donor but keeps the donations, which can still be paid", async () => {
    const donor = await newDonor();
    const donation = (await donate(donor.id, "1000", { payment: cash("100") })).body as Donation;
    expect((await admin.delete(`/v1/donors/${donor.id}`)).status).toBe(204);
    expect((await finance.get(`/v1/donors/${donor.id}`)).status).toBe(404);
    expect((await donate(donor.id, "10")).status).toBe(404);
    expect((await pay(donation.id, cash("900"))).status).toBe(201);
    expect(await donationNow(donation.id)).toMatchObject({ donorName: "Rules Donor", status: "paid" });
  });
});

describe("project figures stay sensible", () => {
  it("refuses a negative or zero estimate for a funded project, and progress outside 0–100", async () => {
    const project = await newProject({ estimatedCost: "100" });
    await fundProject(finance, project.id, "100");
    expect((await pm.patch(`/v1/projects/${project.id}`, { estimatedCost: "-5" })).status).toBe(422);
    expect((await pm.patch(`/v1/projects/${project.id}`, { estimatedCost: "0", status: "funded" })).status).toBe(422);
    expect((await pm.patch(`/v1/projects/${project.id}`, { progressPct: 101 })).status).toBe(422);
    expect((await pm.patch(`/v1/projects/${project.id}`, { progressPct: -1 })).status).toBe(422);
  });
});
