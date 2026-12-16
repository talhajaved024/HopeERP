/**
 * Build plan M0.5 — the five "verified behaviours" of docs/03-database.md §4, plus the
 * migration runner's idempotency (M0.3), exercised directly against the migrated database.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../../scripts/lib/migrator";

const adminUrl = process.env.TEST_ADMIN_DATABASE_URL ?? "";
let client: pg.Client;

beforeAll(async () => {
  client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  await client.query("SET search_path = app, public");
});

afterAll(async () => {
  await client.end();
});

async function newDonation(amount: string): Promise<string> {
  const donor = await client.query<{ id: string }>(
    "INSERT INTO donors (donor_code, full_name) VALUES (next_donor_code(), 'Rule Tester') RETURNING id",
  );
  const donation = await client.query<{ id: string }>(
    "INSERT INTO donations (donor_id, donation_date, amount) VALUES ($1, current_date, $2) RETURNING id",
    [donor.rows[0]?.id, amount],
  );
  return donation.rows[0]?.id ?? "";
}

async function pay(donationId: string, amount: string) {
  return client.query(
    "INSERT INTO payments (donation_id, method, amount, payment_date) VALUES ($1, 'cash', $2, current_date)",
    [donationId, amount],
  );
}

async function donationState(id: string) {
  const { rows } = await client.query<{ amount_paid: string; status: string }>(
    "SELECT amount_paid, status FROM donations WHERE id = $1",
    [id],
  );
  return rows[0];
}

describe("migration runner", () => {
  it("re-running is a no-op", async () => {
    const result = await migrate(adminUrl);
    expect(result.applied).toEqual([]);
    expect(result.skipped).toContain("bootstrap/roles.sql");
    expect(result.skipped).toContain("0001_init.sql");
  });
});

describe("payments keep donations.amount_paid and status in sync", () => {
  it("1–3: partial payment, full payment, then overpayment is rejected", async () => {
    const id = await newDonation("100000");

    await pay(id, "40000");
    expect(await donationState(id)).toEqual({ amount_paid: "40000.00", status: "partially_paid" });

    await pay(id, "60000");
    expect(await donationState(id)).toEqual({ amount_paid: "100000.00", status: "paid" });

    await expect(pay(id, "1")).rejects.toMatchObject({
      code: "23514",
      message: "Payments (100001.00) exceed donation amount (100000.00)",
    });
    expect(await donationState(id)).toEqual({ amount_paid: "100000.00", status: "paid" });
  });

  it("reversing a payment re-derives the donation", async () => {
    const id = await newDonation("500");
    await pay(id, "500");
    await client.query("UPDATE payments SET is_reversed = true WHERE donation_id = $1", [id]);
    expect(await donationState(id)).toEqual({ amount_paid: "0.00", status: "pending" });
  });
});

describe("allocations", () => {
  it("may never exceed the donation amount", async () => {
    const id = await newDonation("1000");
    const project = await client.query<{ id: string }>(
      "INSERT INTO projects (project_code, project_type, title) VALUES (next_project_code(), 'water pump', 'Rule project') RETURNING id",
    );
    await expect(
      client.query(
        "INSERT INTO donation_allocations (donation_id, project_id, amount) VALUES ($1, $2, 1000.01)",
        [id, project.rows[0]?.id],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});

describe("receipt numbers", () => {
  it("4: are sequential per year", async () => {
    // A year no other test uses, so the counter starts at 1 regardless of test order.
    const first = await client.query<{ n: string }>("SELECT next_receipt_no('2031-08-03') AS n");
    const second = await client.query<{ n: string }>("SELECT next_receipt_no('2031-08-03') AS n");
    expect(first.rows[0]?.n).toBe("RCPT-2031-000001");
    expect(second.rows[0]?.n).toBe("RCPT-2031-000002");
  });
});

describe("codes", () => {
  it("donor and project codes follow DN-000001 / HP-YYYY-NNNN", async () => {
    const donor = await client.query<{ c: string }>("SELECT next_donor_code() AS c");
    const project = await client.query<{ c: string }>("SELECT next_project_code('2031-01-15') AS c");
    expect(donor.rows[0]?.c).toMatch(/^DN-\d{6}$/);
    expect(project.rows[0]?.c).toBe("HP-2031-0001");
  });
});

describe("fuzzy donor search", () => {
  it("5: trigram match finds 'Ali Khan' for 'Aly Kan'", async () => {
    await client.query(
      "INSERT INTO donors (donor_code, full_name) VALUES (next_donor_code(), 'Ali Khan')",
    );
    const { rows } = await client.query<{ full_name: string }>(
      "SELECT full_name FROM donors WHERE full_name % 'Aly Kan'",
    );
    expect(rows.map((r) => r.full_name)).toContain("Ali Khan");
  });
});

describe("least privilege", () => {
  it("hope_app cannot modify the audit log or delete financial rows", async () => {
    const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await app.connect();
    try {
      await expect(app.query("UPDATE audit_log SET action = 'x'")).rejects.toMatchObject({
        code: "42501",
      });
      await expect(app.query("DELETE FROM audit_log")).rejects.toMatchObject({ code: "42501" });
      await expect(app.query("DELETE FROM payments")).rejects.toMatchObject({ code: "42501" });
      await expect(app.query("DELETE FROM donations")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.end();
    }
  });
});
