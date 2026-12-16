/** Build plan M3.1 — donors API: CRUD, code generation, search, pagination, timeline, audit. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donor } from "@hope/shared";
import { seeAllRecordsInThisFile, Client, clientFor, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let finance: Client;
let financeUser: TestUser;
let viewer: Client;

beforeAll(async () => {
  ({ client: finance, user: financeUser } = await clientFor("finance"));
  ({ client: viewer } = await clientFor("viewer"));
});

const uniqueEmail = () => `donor-${randomUUID()}@example.org`;

async function createDonor(overrides: Record<string, unknown> = {}): Promise<Donor> {
  const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Test Donor", ...overrides });
  expect(res.status).toBe(201);
  return res.body as Donor;
}

describe("POST /v1/donors", () => {
  it("creates a donor with a server-generated code and records the actor in the audit log", async () => {
    const email = uniqueEmail();
    const phone = uniquePhone();
    const donor = await createDonor({
      fullName: "  Ayesha Siddiqui ",
      email: email.toUpperCase(),
      phone,
      city: "Lahore",
      country: "pk",
      donorCode: "DN-999999", // ignored: unknown keys are stripped
    });
    expect(donor.donorCode).toMatch(/^DN-\d{6}$/);
    expect(donor.donorCode).not.toBe("DN-999999");
    expect(donor).toMatchObject({
      fullName: "Ayesha Siddiqui",
      email,
      phone,
      city: "Lahore",
      country: "PK",
      notes: null,
    });

    const audit = await query<{ actor_id: string; action: string; ip_address: string }>(
      "SELECT actor_id, action, ip_address::text FROM audit_log WHERE table_name = 'donors' AND record_id = $1",
      [donor.id],
    );
    expect(audit).toEqual([
      { actor_id: financeUser.id, action: "INSERT", ip_address: `${finance.ip}/32` },
    ]);
  });

  it("issues increasing codes", async () => {
    const a = await createDonor();
    const b = await createDonor();
    expect(Number(b.donorCode.slice(3))).toBeGreaterThan(Number(a.donorCode.slice(3)));
  });

  it("422 with field errors for invalid input", async () => {
    const res = await finance.post("/v1/donors", {
      fullName: "A",
      email: "nope",
      phone: "abc",
      country: "PAK",
    });
    expect(res.status).toBe(422);
    expect(slug(res)).toBe("validation-failed");
    expect(problem(res).errors?.map((e) => e.path).sort()).toEqual([
      "country",
      "email",
      "fullName",
      "phone",
    ]);
  });

  it("422 when the phone number is missing or empty (required since 2026-12-07)", async () => {
    for (const body of [{ fullName: "No Phone" }, { fullName: "Empty Phone", phone: "  " }, { fullName: "Null Phone", phone: null }]) {
      const res = await finance.post("/v1/donors", body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(problem(res).errors).toEqual([{ path: "phone", message: "Enter the donor's phone number" }]);
    }
    const [row] = await query<{ count: string }>(
      "SELECT count(*) FROM app.donors WHERE full_name IN ('No Phone', 'Empty Phone', 'Null Phone')",
    );
    expect(row?.count).toBe("0");
  });

  it("409 when an active donor already uses the email", async () => {
    const email = uniqueEmail();
    await createDonor({ email });
    const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Second Donor", email });
    expect(res.status).toBe(409);
    expect(slug(res)).toBe("conflict");
    expect(problem(res).errors).toEqual([
      { path: "email", message: "A donor with this email already exists" },
    ]);
  });

  it("401 without a session, 403 for a viewer", async () => {
    expect((await new Client().post("/v1/donors", { phone: uniquePhone(), fullName: "Nobody" })).status).toBe(403); // CSRF first
    const anonymous = new Client();
    anonymous.sendCsrf = false;
    expect((await anonymous.get("/v1/donors")).status).toBe(401);
    expect((await viewer.post("/v1/donors", { phone: uniquePhone(), fullName: "Nobody" })).status).toBe(403);
  });
});

describe("GET /v1/donors", () => {
  it("finds donors by fuzzy name, code prefix and email", async () => {
    const tag = randomUUID().slice(0, 8);
    const donor = await createDonor({
      fullName: `Ali Khan ${tag}`,
      email: `ali.${tag}@example.org`,
    });

    const fuzzy = await viewer.get(`/v1/donors?search=${encodeURIComponent(`Aly Kan ${tag}`)}`);
    expect(fuzzy.status).toBe(200);
    expect(fuzzy.body.data.map((d: Donor) => d.id)).toContain(donor.id);

    const byCode = await viewer.get(`/v1/donors?search=${donor.donorCode}`);
    expect(byCode.body.data.map((d: Donor) => d.id)).toEqual([donor.id]);

    const byEmail = await viewer.get(`/v1/donors?search=ali.${tag}@example`);
    expect(byEmail.body.data.map((d: Donor) => d.id)).toEqual([donor.id]);
  });

  it("treats LIKE wildcards in the search term literally", async () => {
    const res = await viewer.get(`/v1/donors?search=${encodeURIComponent("%_%_%_%_%_%_%_%")}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it("filters by country and city and paginates with signed cursors", async () => {
    const city = `City-${randomUUID().slice(0, 8)}`;
    const created: Donor[] = [];
    for (let i = 0; i < 5; i++) created.push(await createDonor({ city, country: "AE" }));

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string =
        `/v1/donors?country=AE&city=${city.toLowerCase()}&limit=2` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
      const res = await viewer.get(url);
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeLessThanOrEqual(2);
      seen.push(...res.body.data.map((d: Donor) => d.id));
      cursor = res.body.nextCursor as string | null;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    // Newest first, no duplicates, nothing skipped.
    expect(seen).toEqual(created.map((d) => d.id).reverse());
  });

  it("422 for a tampered cursor or an out-of-range limit", async () => {
    const first = await viewer.get("/v1/donors?limit=1");
    const cursor = String(first.body.nextCursor);
    const tampered = await viewer.get(`/v1/donors?cursor=${encodeURIComponent(`x${cursor}`)}`);
    expect(tampered.status).toBe(422);
    expect(problem(tampered).errors?.[0]?.path).toBe("cursor");

    expect((await viewer.get("/v1/donors?limit=101")).status).toBe(422);
    expect((await viewer.get("/v1/donors?limit=0")).status).toBe(422);
  });
});

describe("GET/PATCH/DELETE /v1/donors/:id", () => {
  it("updates fields and can clear optional ones with null", async () => {
    const donor = await createDonor({ city: "Karachi", notes: "old" });
    const res = await finance.patch(`/v1/donors/${donor.id}`, {
      fullName: "Renamed Donor",
      city: null,
      notes: "",
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ fullName: "Renamed Donor", city: null, notes: null });
    expect(new Date(res.body.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(donor.updatedAt).getTime(),
    );
  });

  it("the phone number can be changed but never cleared", async () => {
    const donor = await createDonor({ phone: "+92 321 0000001" });
    for (const phone of [null, ""]) {
      const res = await finance.patch(`/v1/donors/${donor.id}`, { phone });
      expect(res.status, String(phone)).toBe(422);
      expect(problem(res).errors).toEqual([{ path: "phone", message: "Enter the donor's phone number" }]);
    }
    const changed = await finance.patch(`/v1/donors/${donor.id}`, { phone: "+92 321 0000002" });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ phone: "+92 321 0000002" });
  });

  it("a donor recorded before the rule, without a phone, can still be edited without adding one", async () => {
    const [legacy] = await query<{ id: string }>(
      "INSERT INTO app.donors (donor_code, full_name, created_by) VALUES (app.next_donor_code(), 'Legacy No Phone', $1) RETURNING id",
      [financeUser.id],
    );
    const res = await finance.patch(`/v1/donors/${legacy!.id}`, { city: "Multan" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ city: "Multan", phone: null });
  });

  it("422 for an empty patch or a malformed id; 404 for an unknown id", async () => {
    const donor = await createDonor();
    expect((await finance.patch(`/v1/donors/${donor.id}`, {})).status).toBe(422);
    expect((await viewer.get("/v1/donors/not-a-uuid")).status).toBe(422);
    const missing = await viewer.get(`/v1/donors/${randomUUID()}`);
    expect(missing.status).toBe(404);
    expect(slug(missing)).toBe("not-found");
  });

  it("403 for a viewer on PATCH and DELETE", async () => {
    const donor = await createDonor();
    expect((await viewer.patch(`/v1/donors/${donor.id}`, { city: "X" })).status).toBe(403);
    expect((await viewer.delete(`/v1/donors/${donor.id}`)).status).toBe(403);
  });

  it("soft deletes: the donor disappears, the row and its email history stay", async () => {
    const email = uniqueEmail();
    const donor = await createDonor({ email });

    expect((await finance.delete(`/v1/donors/${donor.id}`)).status).toBe(204);
    expect((await viewer.get(`/v1/donors/${donor.id}`)).status).toBe(404);
    expect((await finance.delete(`/v1/donors/${donor.id}`)).status).toBe(404);
    const list = await viewer.get(`/v1/donors?search=${encodeURIComponent(email)}`);
    expect(list.body.data).toEqual([]);

    const rows = await query<{ deleted: boolean }>(
      "SELECT deleted_at IS NOT NULL AS deleted FROM donors WHERE id = $1",
      [donor.id],
    );
    expect(rows).toEqual([{ deleted: true }]);

    // The email is free again for a new active donor.
    await createDonor({ email });
  });
});

describe("GET /v1/donors/:id/timeline", () => {
  it("lists donations and payments, newest first", async () => {
    const donor = await createDonor();
    const donation = await finance.post(
      "/v1/donations",
      {
        donorId: donor.id,
        donationDate: "2026-08-03",
        amount: "1000",
        payment: { method: "cash", amount: "250.50", paymentDate: "2026-08-03" },
      },
      { "Idempotency-Key": randomUUID() },
    );
    expect(donation.status).toBe(201);

    const res = await viewer.get(`/v1/donors/${donor.id}/timeline`);
    expect(res.status).toBe(200);
    const events = res.body.events as { type: string; amount: string; donationId: string }[];
    expect(events.map((e) => e.type).sort()).toEqual(["donation", "payment"]);
    expect(events.find((e) => e.type === "payment")).toMatchObject({
      amount: "250.50",
      currency: "PKR",
      donationId: donation.body.id,
      isReversed: false,
    });

    expect((await viewer.get(`/v1/donors/${randomUUID()}/timeline`)).status).toBe(404);
  });
});
