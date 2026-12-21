/** Two people editing the same record: the second one is told, nothing is overwritten (migration 0061). */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donation, Project } from "@hope/shared";
import { type Client, clientFor, problem, query, slug, uniquePhone } from "../helpers";

let admin: Client;
let colleague: Client;
let donorId: string;
const key = () => ({ "Idempotency-Key": randomUUID() });
const unique = (t: string) => `${t} ${randomUUID().slice(0, 8)}`;
const donation = async () => (await admin.post("/v1/donations", { donorId, donationDate: "2026-08-03", amount: "500" }, key())).body as Donation;
const project = async () => (await admin.post("/v1/projects", { title: unique("Edited"), projectType: "Pump", estimatedCost: "900" })).body as Project;

beforeAll(async () => {
  ({ client: admin } = await clientFor("admin"));
  ({ client: colleague } = await clientFor("super_admin"));
  donorId = (await admin.post("/v1/donors", { fullName: "Edited Donor", phone: uniquePhone() })).body.id;
});

describe("the second person is told", () => {
  const cases: [string, () => Promise<string>, Record<string, unknown>, Record<string, unknown>][] = [
    ["donor", async () => `/v1/donors/${(await admin.post("/v1/donors", { fullName: "Two Editors", phone: uniquePhone() })).body.id}`, { city: "Multan" }, { city: "Lahore" }],
    ["donation", async () => `/v1/donations/${(await donation()).id}`, { purpose: "Water" }, { purpose: "Food" }],
    ["project", async () => `/v1/projects/${(await project()).id}`, { address: "Street 1" }, { address: "Street 2" }],
    ["vendor", async () => `/v1/vendors/${(await admin.post("/v1/vendors", { name: unique("Two Editors"), phone: uniquePhone() })).body.id}`, { bankName: "Meezan" }, { bankName: "HBL" }],
  ];
  it.each(cases)("%s", async (what, create, first, second) => {
    const url = await create();
    const opened = (await admin.get(url)).body.revision as number;
    expect(opened).toBeGreaterThanOrEqual(1);
    const saved = await admin.patch(url, { ...first, expectedRevision: opened });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.revision).toBe(opened + 1);

    const late = await colleague.patch(url, { ...second, expectedRevision: opened });
    expect([late.status, slug(late)]).toEqual([409, "record-changed"]);
    expect(problem(late).detail).toContain(`This ${what} was changed after you opened it`);
    expect((await admin.get(url)).body).toMatchObject({ ...first, revision: opened + 1 });

    // With the latest revision, or without the check (portals released before), it saves.
    expect((await colleague.patch(url, { ...second, expectedRevision: opened + 1 })).status).toBe(200);
    expect((await admin.patch(url, first)).status).toBe(200);
    expect((await admin.patch(url, { expectedRevision: opened + 3 })).status).toBe(422);
  });

  it("payment", async () => {
    const d = await donation();
    const paid = (await admin.post(`/v1/donations/${d.id}/payments`, { method: "cash", amount: "100", paymentDate: "2026-08-03" }, key())).body.payment;
    const url = `/v1/payments/${paid.id}`;
    expect((await admin.patch(url, { paymentDate: "2026-08-04", expectedRevision: paid.revision })).status).toBe(200);
    const late = await colleague.patch(url, { paymentDate: "2026-08-05", expectedRevision: paid.revision });
    expect([late.status, slug(late)]).toEqual([409, "record-changed"]);
  });

  it("two saves at the same moment: one is kept, the other is told", async () => {
    const p = await project();
    const results = await Promise.all(["A", "B", "C"].map((x) => admin.patch(`/v1/projects/${p.id}`, { address: `Street ${x}`, expectedRevision: p.revision })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });
});

describe("no false alarms", () => {
  it("payments and allocations don't count as edits of the donation or project", async () => {
    const name = unique("Serial");
    const code = (await admin.post("/v1/admin/lookups/project_names", { label: name })).body.code;
    await admin.post("/v1/admin/lookups/project_types", { label: "M-Full", projectCode: code });
    await query("UPDATE project_series SET last_number = COALESCE(last_number, 0)");
    const p = (await admin.post("/v1/projects", { title: name, projectType: "M-Full", estimatedCost: "900" })).body as Project;
    const d = await donation();
    expect((await admin.post(`/v1/donations/${d.id}/payments`, { method: "cash", amount: "500", paymentDate: "2026-08-03" }, key())).status).toBe(201);
    expect((await admin.post("/v1/allocations", { donationId: d.id, projectId: p.id, amount: "500" })).status).toBe(201);

    const after = (await admin.get(`/v1/donations/${d.id}`)).body as Donation;
    expect(after).toMatchObject({ status: "paid", amountPaid: "500.00", revision: d.revision });
    const funded = (await admin.get(`/v1/projects/${p.id}`)).body as Project;
    expect(funded.projectCode).not.toBe(p.projectCode);
    expect(funded.revision).toBe(p.revision);
    expect((await admin.patch(`/v1/projects/${p.id}`, { address: "Street 9", expectedRevision: p.revision })).status).toBe(200);
  });

  it("saving a donor's same phone again is no change, and the revision stays out of the audit history", async () => {
    const phone = uniquePhone();
    const d = (await admin.post("/v1/donors", { fullName: "Same Phone", phone })).body;
    expect((await admin.patch(`/v1/donors/${d.id}`, { phone })).body.revision).toBe(d.revision);
    const rows = await query<{ has: boolean }>("SELECT (coalesce(old_data, '{}') || coalesce(new_data, '{}')) ? 'revision' AS has FROM audit_log WHERE table_name = 'donors' AND record_id = $1", [d.id]);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((r) => !r.has)).toBe(true);
  });
});
