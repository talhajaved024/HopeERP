/** Records are saved once: repeated forms, vendors sharing a phone, and "this may already be recorded" (migration 0060). */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donation, Project, Vendor } from "@hope/shared";
import { type Client, clientFor, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

let admin: Client;
let pm: Client;
let pmUser: TestUser;
let finance: Client;
const key = () => ({ "Idempotency-Key": randomUUID() });
const title = () => `Saved once ${randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  ({ client: admin } = await clientFor("admin"));
  ({ client: pm, user: pmUser } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
});

describe("one project per form", () => {
  const add = (body: Record<string, unknown>, headers: Record<string, string>, client = pm) => client.post("/v1/projects", { projectType: "Pump", ...body }, headers);
  const count = async (t: string) => (await query("SELECT 1 FROM projects WHERE title = $1", [t])).length;

  it("the same form sent again answers with the first project, and announces it once", async () => {
    const headers = key();
    const body = { title: title() };
    const first = await add(body, headers);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await add(body, headers);
    expect(again.status).toBe(200);
    expect((again.body as Project).id).toBe(first.body.id);
    expect(await count(body.title)).toBe(1);
    expect(await query("SELECT 1 FROM audit_log WHERE table_name = 'projects' AND action = 'INSERT' AND record_id = $1", [first.body.id])).toHaveLength(1);
  });

  it("sent six times at once, it is saved once and uses one serial number", async () => {
    const name = title();
    const code = (await admin.post("/v1/admin/lookups/project_names", { label: name })).body.code;
    await admin.post("/v1/admin/lookups/project_types", { label: "M-Full", projectCode: code });
    const last = async () => (await query<{ n: number }>("SELECT last_number AS n FROM project_series WHERE code = 'M'"))[0]!.n;
    await query("UPDATE project_series SET last_number = COALESCE(last_number, 0)");
    const before = await last();
    const headers = key();
    const results = await Promise.all(Array.from({ length: 6 }, () => add({ title: name, projectType: "M-Full" }, headers)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(await count(name)).toBe(1);
    expect(await last()).toBe(before + 1);
  });

  it("refuses a used key with other details or from someone else, and saves nothing", async () => {
    const headers = key();
    const body = { title: title() };
    expect((await add(body, headers)).status).toBe(201);
    const changed = title();
    const other = await add({ title: changed }, headers);
    expect([other.status, slug(other)]).toEqual([409, "idempotency-key-reused"]);
    expect(await count(changed)).toBe(0);
    const colleague = await clientFor("project_manager");
    expect(slug(await add(body, headers, colleague.client))).toBe("idempotency-key-reused");
    expect((await add(body, { "Idempotency-Key": "not-a-uuid" })).status).toBe(422);
  });

  it("a refused form can be corrected and sent again; two forms are two projects; no key still works", async () => {
    const headers = key();
    const body = { title: title() };
    expect((await add({ ...body, vendorId: randomUUID() }, headers)).status).toBe(422);
    expect((await add(body, headers)).status).toBe(201);
    expect((await add(body, key())).status).toBe(201);
    expect((await add(body, {})).status).toBe(201);
    expect(await count(body.title)).toBe(3);
    const [row] = await query<{ text: string }>("SELECT to_jsonb(r)::text AS text FROM create_requests r WHERE user_id = $1 LIMIT 1", [pmUser.id]);
    expect(row!.text).not.toContain("Saved once");
  });
});

describe("vendors", () => {
  const add = (body: Record<string, unknown>, headers: Record<string, string> = {}) => admin.post("/v1/vendors", { name: title(), ...body }, headers);

  it("the same form sent at once is one vendor", async () => {
    const headers = key();
    const body = { name: title(), phone: uniquePhone() };
    const results = await Promise.all(Array.from({ length: 4 }, () => add(body, headers)));
    expect(results.map((r) => r.status).sort(), JSON.stringify(results.map((r) => r.body))).toEqual([200, 200, 200, 201]);
    expect(new Set(results.map((r) => (r.body as Vendor).id)).size).toBe(1);
    expect(await query("SELECT 1 FROM vendors WHERE name = $1", [body.name])).toHaveLength(1);
  });

  it("refuses a phone number another vendor has, however it is written, and names that vendor", async () => {
    const digits = uniquePhone().replace(/\D/g, "").slice(-9);
    const first = (await add({ phone: `03${digits}` })).body as Vendor;
    expect(first.id).toBeTruthy();
    for (const phone of [`03${digits}`, `+92 3${digits}`, `0092-3${digits}`]) {
      const res = await add({ phone });
      expect([res.status, slug(res)], phone).toEqual([409, "conflict"]);
      expect(problem(res).errors?.[0]).toMatchObject({ path: "phone", message: expect.stringContaining(first.vendorCode) });
    }
    // Switched off, it still has its number.
    await admin.patch(`/v1/vendors/${first.id}`, { isActive: false });
    expect((await add({ phone: `03${digits}` })).status).toBe(409);

    const second = (await add({ phone: uniquePhone() })).body as Vendor;
    expect((await admin.patch(`/v1/vendors/${second.id}`, { phone: `03${digits}` })).status).toBe(409);
    // Its own number again, or written differently, is not a change of number.
    expect((await admin.patch(`/v1/vendors/${first.id}`, { phone: `+923${digits}`, name: "Renamed" })).body).toMatchObject({ name: "Renamed", phone: `+923${digits}` });
  });

  it("two people adding the same number at once: one succeeds", async () => {
    const phone = uniquePhone();
    const results = await Promise.all([add({ phone }, key()), add({ phone }, key()), add({ phone })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it("also protects a vendor saved before numbers were checked", async () => {
    const phone = uniquePhone();
    const old = (await add({ phone })).body as Vendor;
    await query("UPDATE vendors SET phone_hash = NULL WHERE id = $1", [old.id]);
    expect((await add({ phone })).status).toBe(409);
  });
});

describe("this may already be recorded", () => {
  let donorId: string;
  beforeAll(async () => {
    donorId = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Twice Donor" })).body.id;
  });
  const give = (extra: Record<string, unknown> = {}, headers = key(), client = finance) =>
    client.post("/v1/donations", { donorId, donationDate: "2026-08-03", amount: "500", ...extra }, headers);

  it("asks about a donation with the same donor, amount and date, then saves it when told to", async () => {
    const first = await give({ warnIfDuplicate: true });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const headers = key();
    const asked = await give({ warnIfDuplicate: true }, headers);
    expect([asked.status, slug(asked)]).toEqual([409, "possible-duplicate"]);
    expect(problem(asked).detail).toBe(`This donor already has a donation of PKR 500 dated 3 August 2026: Record No ${(first.body as Donation).recordNo}.`);
    expect(await query("SELECT 1 FROM donations WHERE donor_id = $1", [donorId])).toHaveLength(1);
    expect((await give({}, headers)).status).toBe(201);
    for (const different of [{ amount: "501" }, { donationDate: "2026-08-04" }, { currency: "USD" }]) {
      expect((await give({ ...different, warnIfDuplicate: true })).status, JSON.stringify(different)).toBe(201);
    }
    // Retrying a saved form is not a duplicate of itself.
    expect((await give({ warnIfDuplicate: true }, headers)).status).toBe(200);
  });

  it("asks one of two people who enter it at the same moment, without naming the other", async () => {
    const other = await clientFor("project_manager");
    const results = await Promise.all([give({ amount: "750", warnIfDuplicate: true }), give({ amount: "750", warnIfDuplicate: true }, key(), other.client)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const asked = JSON.stringify(results.find((r) => r.status === 409)!.body);
    expect(asked).not.toContain("Twice Donor");
    expect(asked).not.toContain(other.user.id);
  });

  it("asks about an equal payment on the same day only when no Transaction ID was entered", async () => {
    const donation = (await give({ amount: "9000", donationDate: "2026-08-10" })).body as Donation;
    const pay = (extra: Record<string, unknown> = {}, headers = key()) =>
      finance.post(`/v1/donations/${donation.id}/payments`, { method: "cash", amount: "100", paymentDate: "2026-08-10", ...extra }, headers);
    expect((await pay({ warnIfDuplicate: true })).status).toBe(201);
    const headers = key();
    const asked = await pay({ warnIfDuplicate: true }, headers);
    expect([asked.status, slug(asked)]).toEqual([409, "possible-duplicate"]);
    expect(problem(asked).detail).toContain("PKR 100 dated 10 August 2026");
    expect((await pay({}, headers)).status).toBe(201);
    expect((await pay({ warnIfDuplicate: true, transactionRef: `TX-${randomUUID()}` })).status).toBe(201);
    expect((await pay({ warnIfDuplicate: true, paymentDate: "2026-08-11" })).status).toBe(201);
    // A reversed payment no longer counts.
    const other = (await pay({ amount: "77" })).body.payment.id;
    expect((await finance.post(`/v1/payments/${other}/reverse`, { reason: "Entered by mistake" })).status).toBeLessThan(300);
    expect((await pay({ amount: "77", warnIfDuplicate: true })).status).toBe(201);
  });
});
