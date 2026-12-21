/** Build plan M3.3 / M3.4 — donations (idempotent, atomic) and payments (record, reverse). */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donation, DonationDetail, Donor, PaymentResult } from "@hope/shared";
import { seeAllRecordsInThisFile, Client, clientFor, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let finance: Client;
let financeUser: TestUser;
let viewer: Client;
let manager: Client;
let donor: Donor;

beforeAll(async () => {
  ({ client: finance, user: financeUser } = await clientFor("finance"));
  ({ client: viewer } = await clientFor("viewer"));
  ({ client: manager } = await clientFor("project_manager"));
  const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Money Donor" });
  donor = res.body as Donor;
});

const key = () => ({ "Idempotency-Key": randomUUID() });

function donationBody(overrides: Record<string, unknown> = {}) {
  return { donorId: donor.id, donationDate: "2026-08-03", amount: "100000", ...overrides };
}

async function createDonation(overrides: Record<string, unknown> = {}): Promise<Donation> {
  const res = await finance.post("/v1/donations", donationBody(overrides), key());
  expect(res.status).toBe(201);
  return res.body as Donation;
}

const pay = (donationId: string, amount: string, extra: Record<string, unknown> = {}) =>
  finance.post(`/v1/donations/${donationId}/payments`, {
    method: "bank_transfer",
    amount,
    paymentDate: "2026-08-04",
    ...extra,
  }, key());

describe("the main flow (build plan M3 acceptance)", () => {
  it("donation 100,000 with 40,000 paid → Partial → pay 60,000 → Paid → 1 more is rejected", async () => {
    const donation = await createDonation({
      purpose: "Water pump",
      payment: { method: "cash", amount: "40000", paymentDate: "2026-08-03" },
    });
    expect(donation).toMatchObject({
      donorId: donor.id,
      donorName: "Money Donor",
      amount: "100000.00",
      currency: "PKR",
      amountPaid: "40000.00",
      amountRemaining: "60000.00",
      status: "partially_paid",
      purpose: "Water pump",
    });

    const second = await pay(donation.id, "60000");
    expect(second.status).toBe(201);
    expect((second.body as PaymentResult).donation).toMatchObject({
      amountPaid: "100000.00",
      amountRemaining: "0.00",
      status: "paid",
    });
    expect((second.body as PaymentResult).payment).toMatchObject({
      amount: "60000.00",
      currency: "PKR",
      method: "bank_transfer",
      isReversed: false,
    });

    const over = await pay(donation.id, "1");
    expect(over.status).toBe(422);
    expect(slug(over)).toBe("payment-exceeds-donation");
    expect(problem(over).detail).toBe("Payments (100001.00) exceed donation amount (100000.00)");
    expect(problem(over).errors).toEqual([
      { path: "amount", message: "Payment exceeds donation amount" },
    ]);

    const detail = await viewer.get(`/v1/donations/${donation.id}`);
    expect(detail.status).toBe(200);
    const body = detail.body as DonationDetail;
    expect(body.status).toBe("paid");
    expect(body.payments.map((p) => p.amount)).toEqual(["40000.00", "60000.00"]);
    expect(body.amountAllocated).toBe("0.00");
  });
});

describe("POST /v1/donations", () => {
  it("is atomic: an overpaying first payment creates neither payment nor donation", async () => {
    const fresh = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Atomic Donor" })).body as Donor;
    const res = await finance.post(
      "/v1/donations",
      {
        donorId: fresh.id,
        donationDate: "2026-08-03",
        amount: "500",
        payment: { method: "cash", amount: "500.01", paymentDate: "2026-08-03" },
      },
      key(),
    );
    expect(res.status).toBe(422);
    expect(slug(res)).toBe("payment-exceeds-donation");
    const list = await viewer.get(`/v1/donations?donorId=${fresh.id}`);
    expect(list.body.data).toEqual([]);
  });

  it("replaying the same Idempotency-Key returns the same donation and creates nothing new", async () => {
    const headers = key();
    const body = donationBody({ amount: "750.25" });
    const first = await finance.post("/v1/donations", body, headers);
    const replay = await finance.post("/v1/donations", body, headers);

    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
    const rows = await query("SELECT 1 FROM donations WHERE idempotency_key = $1", [
      headers["Idempotency-Key"],
    ]);
    expect(rows).toHaveLength(1);
  });

  it("concurrent requests with the same key yield one donation", async () => {
    const headers = key();
    const body = donationBody({
      amount: "900",
      payment: { method: "cash", amount: "100", paymentDate: "2026-08-03" },
    });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => finance.post("/v1/donations", body, headers)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);

    const rows = await query<{ payments: string }>(
      `SELECT count(p.id)::text AS payments FROM donations d
       LEFT JOIN payments p ON p.donation_id = d.id WHERE d.idempotency_key = $1 GROUP BY d.id`,
      [headers["Idempotency-Key"]],
    );
    expect(rows).toEqual([{ payments: "1" }]);
  });

  it("422 without a valid Idempotency-Key", async () => {
    const missing = await finance.post("/v1/donations", donationBody());
    expect(missing.status).toBe(422);
    expect(problem(missing).errors?.[0]?.path).toBe("idempotency-key");
    const bad = await finance.post("/v1/donations", donationBody(), { "Idempotency-Key": "abc" });
    expect(bad.status).toBe(422);
  });

  it("422 for invalid money, dates and currencies", async () => {
    for (const patch of [
      { amount: "0" },
      { amount: "-5" },
      { amount: "10.999" },
      { amount: 100 },
      { amount: "1e5" },
      { donationDate: "03/08/2026" },
      { currency: "rupees" },
      { donorId: "nope" },
    ]) {
      const res = await finance.post("/v1/donations", donationBody(patch), key());
      expect(res.status, JSON.stringify(patch)).toBe(422);
      expect(slug(res)).toBe("validation-failed");
    }
  });

  it("ignores client-supplied status and amountPaid", async () => {
    const donation = await createDonation({ status: "paid", amountPaid: "100000" });
    expect(donation).toMatchObject({ status: "pending", amountPaid: "0.00" });
  });

  it("404 for an unknown or deleted donor", async () => {
    const unknown = await finance.post("/v1/donations", donationBody({ donorId: randomUUID() }), key());
    expect(unknown.status).toBe(404);

    const gone = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Deleted Donor" })).body as Donor;
    await finance.delete(`/v1/donors/${gone.id}`);
    const deleted = await finance.post("/v1/donations", donationBody({ donorId: gone.id }), key());
    expect(deleted.status).toBe(404);
  });

  it("401 without a session; 403 for a viewer", async () => {
    const anonymous = new Client();
    expect((await anonymous.get("/v1/donations")).status).toBe(401);
    for (const client of [viewer]) {
      const res = await client.post("/v1/donations", donationBody(), key());
      expect(res.status).toBe(403);
      expect(slug(res)).toBe("forbidden");
    }
  });

  it("records who created it", async () => {
    const donation = await createDonation();
    const rows = await query<{ created_by: string; actor_id: string }>(
      `SELECT d.created_by, a.actor_id FROM donations d
       JOIN audit_log a ON a.table_name = 'donations' AND a.record_id = d.id AND a.action = 'INSERT'
       WHERE d.id = $1`,
      [donation.id],
    );
    expect(rows).toEqual([{ created_by: financeUser.id, actor_id: financeUser.id }]);
  });
});

describe("GET /v1/donations", () => {
  it("filters by donor, status and date range, newest first, with keyset pagination", async () => {
    const fresh = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "List Donor" })).body as Donor;
    const dates = ["2026-01-10", "2026-02-10", "2026-03-10"];
    for (const donationDate of dates) {
      await createDonation({ donorId: fresh.id, donationDate, amount: "100" });
    }
    const paid = await createDonation({
      donorId: fresh.id,
      donationDate: "2026-04-10",
      amount: "100",
      payment: { method: "cash", amount: "100", paymentDate: "2026-04-10" },
    });

    const all = await viewer.get(`/v1/donations?donorId=${fresh.id}`);
    expect(all.body.data.map((d: Donation) => d.donationDate)).toEqual([
      "2026-04-10",
      "2026-03-10",
      "2026-02-10",
      "2026-01-10",
    ]);

    const onlyPaid = await viewer.get(`/v1/donations?donorId=${fresh.id}&status=paid`);
    expect(onlyPaid.body.data.map((d: Donation) => d.id)).toEqual([paid.id]);

    const ranged = await viewer.get(
      `/v1/donations?donorId=${fresh.id}&from=2026-02-01&to=2026-03-31`,
    );
    expect(ranged.body.data.map((d: Donation) => d.donationDate)).toEqual([
      "2026-03-10",
      "2026-02-10",
    ]);

    const page1 = await viewer.get(`/v1/donations?donorId=${fresh.id}&limit=3`);
    expect(page1.body.data).toHaveLength(3);
    const page2 = await viewer.get(
      `/v1/donations?donorId=${fresh.id}&limit=3&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    );
    expect(page2.body.data.map((d: Donation) => d.donationDate)).toEqual(["2026-01-10"]);
    expect(page2.body.nextCursor).toBeNull();

    expect((await viewer.get("/v1/donations?status=bogus")).status).toBe(422);
  });
});

describe("PATCH /v1/donations/:id", () => {
  it("cannot lower the amount below what is already paid", async () => {
    const donation = await createDonation({
      amount: "1000",
      payment: { method: "cash", amount: "600", paymentDate: "2026-08-03" },
    });
    const res = await finance.patch(`/v1/donations/${donation.id}`, { amount: "599.99" });
    expect(res.status).toBe(422);
    expect(problem(res).errors?.[0]?.path).toBe("amount");
  });

  it("re-derives the status when the amount changes", async () => {
    const donation = await createDonation({
      amount: "1000",
      payment: { method: "cash", amount: "600", paymentDate: "2026-08-03" },
    });
    const lowered = await finance.patch(`/v1/donations/${donation.id}`, { amount: "600" });
    expect(lowered.status).toBe(200);
    expect(lowered.body).toMatchObject({ amount: "600.00", status: "paid", amountRemaining: "0.00" });

    const raised = await finance.patch(`/v1/donations/${donation.id}`, {
      amount: "2000",
      purpose: "Solar panels",
    });
    expect(raised.body).toMatchObject({
      amount: "2000.00",
      status: "partially_paid",
      amountRemaining: "1400.00",
      purpose: "Solar panels",
    });
  });

  it("403 for a viewer, 404 for an unknown donation, 422 for an empty patch", async () => {
    const donation = await createDonation();
    expect((await viewer.patch(`/v1/donations/${donation.id}`, { purpose: "x" })).status).toBe(403);
    expect((await finance.patch(`/v1/donations/${randomUUID()}`, { purpose: "x" })).status).toBe(404);
    expect((await finance.patch(`/v1/donations/${donation.id}`, {})).status).toBe(422);
  });
});

describe("payments", () => {
  it("409 when the same method + transaction reference is recorded twice", async () => {
    const donation = await createDonation();
    const ref = `TXN-${randomUUID()}`;
    expect((await pay(donation.id, "10", { transactionRef: ref })).status).toBe(201);
    const duplicate = await pay(donation.id, "10", { transactionRef: ref });
    expect(duplicate.status).toBe(409);
    expect(slug(duplicate)).toBe("conflict");
    expect(problem(duplicate).errors?.[0]?.path).toBe("transactionRef");
  });

  it("two concurrent payments that together exceed the donation: exactly one succeeds", async () => {
    const donation = await createDonation({ amount: "1000" });
    const results = await Promise.all([pay(donation.id, "600"), pay(donation.id, "600")]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const detail = await viewer.get(`/v1/donations/${donation.id}`);
    expect(detail.body).toMatchObject({ amountPaid: "600.00", status: "partially_paid" });
  });

  it("422 for invalid input, 404 for an unknown donation, 401/403 without permission", async () => {
    const donation = await createDonation();
    expect((await pay(donation.id, "0")).status).toBe(422);
    expect((await pay(donation.id, "10", { method: "bitcoin" })).status).toBe(422);
    expect((await pay(randomUUID(), "10")).status).toBe(404);

    const body = { method: "cash", amount: "10", paymentDate: "2026-08-04" };
    for (const client of [viewer]) {
      const res = await client.post(`/v1/donations/${donation.id}/payments`, body);
      expect(res.status).toBe(403);
    }
    const anonymous = new Client();
    anonymous.sendCsrf = false;
    expect((await anonymous.get("/v1/payments")).status).toBe(401);
  });

  it("reverses a payment with a reason, re-deriving the donation; never deletes", async () => {
    const donation = await createDonation({ amount: "300" });
    const paid = (await pay(donation.id, "300")).body as PaymentResult;
    expect(paid.donation.status).toBe("paid");

    const noReason = await finance.post(`/v1/payments/${paid.payment.id}/reverse`, {});
    expect(noReason.status).toBe(422);
    expect(problem(noReason).errors?.[0]?.path).toBe("reason");

    for (const client of [viewer, manager]) {
      const res = await client.post(`/v1/payments/${paid.payment.id}/reverse`, { reason: "nope" });
      expect(res.status).toBe(403);
    }

    const reversed = await finance.post(`/v1/payments/${paid.payment.id}/reverse`, {
      reason: "Cheque bounced",
    });
    expect(reversed.status).toBe(200);
    expect((reversed.body as PaymentResult).payment.isReversed).toBe(true);
    expect((reversed.body as PaymentResult).donation).toMatchObject({
      amountPaid: "0.00",
      status: "pending",
    });

    const again = await finance.post(`/v1/payments/${paid.payment.id}/reverse`, {
      reason: "Twice",
    });
    expect(again.status).toBe(409);

    // The row is still there, and the reason is in the audit trail with the actor.
    const rows = await query<{ is_reversed: boolean }>(
      "SELECT is_reversed FROM payments WHERE id = $1",
      [paid.payment.id],
    );
    expect(rows).toEqual([{ is_reversed: true }]);
    const audit = await query<{ actor_id: string; reason: string }>(
      `SELECT actor_id, new_data->>'reason' AS reason FROM audit_log
       WHERE action = 'PAYMENT_REVERSED' AND record_id = $1`,
      [paid.payment.id],
    );
    expect(audit).toEqual([{ actor_id: financeUser.id, reason: "Cheque bounced" }]);

    // The freed amount can be paid again.
    expect((await pay(donation.id, "300")).status).toBe(201);
    expect((await finance.post(`/v1/payments/${randomUUID()}/reverse`, { reason: "none" })).status).toBe(404);
  });

  it("GET /v1/payments lists payments with donor details", async () => {
    const donation = await createDonation({ amount: "50" });
    await pay(donation.id, "20");
    const res = await viewer.get(`/v1/payments?donationId=${donation.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      donationId: donation.id,
      donorId: donor.id,
      donorName: "Money Donor",
      amount: "20.00",
      currency: "PKR",
    });
  });
});

describe("consistency", () => {
  it("amount_paid always equals the sum of non-reversed payments (docs/03-database.md §8)", async () => {
    const rows = await query(
      `SELECT d.id FROM donations d
       LEFT JOIN payments p ON p.donation_id = d.id AND NOT p.is_reversed
       GROUP BY d.id HAVING d.amount_paid <> COALESCE(sum(p.amount), 0)`,
    );
    expect(rows).toEqual([]);
  });
});

/** Security assessment SEC-003: a retried payment form records one payment. */
describe("POST /v1/donations/:id/payments is idempotent", () => {
  const body = { method: "cash", amount: "250", paymentDate: "2026-08-04" };
  const send = (donationId: string, headers: Record<string, string>, payload: Record<string, unknown> = body, client = finance) =>
    client.post(`/v1/donations/${donationId}/payments`, payload, headers);
  const paymentRows = (donationId: string) => query<{ id: string }>("SELECT id FROM payments WHERE donation_id = $1", [donationId]);

  it("a retry with the same key returns the first payment: one ledger entry, one notification", async () => {
    const donation = await createDonation({ amount: "1000" });
    const headers = key();
    const first = await send(donation.id, headers);
    const retry = await send(donation.id, headers);

    expect([first.status, retry.status]).toEqual([201, 200]);
    expect((retry.body as PaymentResult).payment).toEqual((first.body as PaymentResult).payment);
    expect((retry.body as PaymentResult).donation).toMatchObject({ amountPaid: "250.00", status: "partially_paid" });
    expect(await paymentRows(donation.id)).toHaveLength(1);
    const notified = await query("SELECT 1 FROM notifications WHERE kind = 'payment_recorded' AND entity_id = $1", [
      (first.body as PaymentResult).payment.id,
    ]);
    expect(notified).toHaveLength(1);
  });

  it("concurrent retries with the same key yield one payment", async () => {
    const donation = await createDonation({ amount: "1000" });
    const headers = key();
    const results = await Promise.all(Array.from({ length: 6 }, () => send(donation.id, headers)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => (r.body as PaymentResult).payment.id)).size).toBe(1);
    expect(await paymentRows(donation.id)).toHaveLength(1);
    expect((await viewer.get(`/v1/donations/${donation.id}`)).body).toMatchObject({ amountPaid: "250.00" });
  });

  it("two forms (two keys) record two equal installments", async () => {
    const donation = await createDonation({ amount: "1000" });
    expect((await send(donation.id, key())).status).toBe(201);
    expect((await send(donation.id, key())).status).toBe(201);
    expect(await paymentRows(donation.id)).toHaveLength(2);
    expect((await viewer.get(`/v1/donations/${donation.id}`)).body).toMatchObject({ amountPaid: "500.00" });
  });

  it("409 when a used key arrives with a different payment, donation or person; nothing is recorded", async () => {
    const donation = await createDonation({ amount: "1000" });
    const other = await createDonation({ amount: "1000" });
    const { client: colleague } = await clientFor("finance");
    const headers = key();
    expect((await send(donation.id, headers)).status).toBe(201);

    const attempts = [
      await send(donation.id, headers, { ...body, amount: "300" }),
      await send(donation.id, headers, { ...body, paymentDate: "2026-08-03" }),
      await send(donation.id, headers, { ...body, transactionRef: "TX-1" }),
      await send(other.id, headers),
      await send(donation.id, headers, body, colleague),
    ];
    for (const res of attempts) {
      expect(res.status).toBe(409);
      expect(slug(res)).toBe("idempotency-key-reused");
      // The refusal says nothing about the payment the key belongs to.
      // (Its random IDs are left out: one can contain "250" by chance.)
      expect(JSON.stringify({ ...res.body, requestId: "", instance: "" })).not.toContain("250");
    }
    expect(await paymentRows(donation.id)).toHaveLength(1);
    expect(await paymentRows(other.id)).toEqual([]);
  });

  it("a key whose first attempt failed can be used again by the corrected form", async () => {
    const donation = await createDonation({ amount: "100" });
    const headers = key();
    expect((await send(donation.id, headers, { ...body, amount: "101" })).status).toBe(422);
    expect((await send(donation.id, headers, { ...body, amount: "100" })).status).toBe(201);
    expect(await paymentRows(donation.id)).toHaveLength(1);
  });

  it("422 without an Idempotency-Key, or with one that is not a UUID", async () => {
    const donation = await createDonation({ amount: "1000" });
    for (const res of [await finance.post(`/v1/donations/${donation.id}/payments`, body), await send(donation.id, { "Idempotency-Key": "abc" })]) {
      expect(res.status).toBe(422);
      expect(slug(res)).toBe("validation-failed");
    }
    expect(await paymentRows(donation.id)).toEqual([]);
  });
});
