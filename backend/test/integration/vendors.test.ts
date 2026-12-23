/** Vendors (migration 0056): who may see and change them, their images, and the vendor of a project. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { ImagePresigned, Project, Vendor, VendorListItem, VendorRef } from "@hope/shared";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { encryptField, hashPassword } from "../../src/lib/crypto";
import { drainJobs } from "../../src/jobs/queue";
import { setStorage } from "../../src/lib/storage";
import { emailLookup, mailboxLookup } from "../../src/modules/donors/contacts";
import { approveWaiting, Client, clientFor, memoryStorage, PASSWORD, problem, query, seeAllRecordsInThisFile, type TestUser, uniquePhone } from "../helpers";

// About vendors, not who sees whose donations (data-scope.test.ts).
seeAllRecordsInThisFile();

let superAdmin: Client;
let admin: Client;
let adminUser: TestUser;
let finance: Client;
let pm: Client;
let viewer: Client;
const { storage, objects } = memoryStorage();

beforeAll(async () => {
  setStorage(storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  ({ client: superAdmin } = await clientFor("super_admin"));
  ({ client: admin, user: adminUser } = await clientFor("admin"));
  ({ client: finance } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: viewer } = await clientFor("viewer"));
});

const V = "/v1/vendors";
const unique = (text: string) => `${text} ${randomUUID().slice(0, 8)}`;
const jpeg = () =>
  sharp({ create: { width: 1000, height: 630, channels: 3, background: { r: 20, g: 120, b: 110 } } })
    .withExif({ IFD0: { Copyright: "PRIVATE-EXIF-MARKER" } })
    .jpeg()
    .toBuffer();

async function upload(slot: "photo" | "cnic_front" | "cnic_back", file?: Buffer): Promise<string> {
  const body = file ?? (await jpeg());
  const res = await admin.post(`${V}/image-uploads`, { slot, mimeType: "image/jpeg", bytes: body.length });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const { key } = res.body as ImagePresigned;
  await storage.put(key, body, "image/jpeg");
  return key;
}
async function vendor(extra: Record<string, unknown> = {}): Promise<Vendor> {
  const res = await admin.post(V, { name: unique("Vendor"), phone: uniquePhone(), ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Vendor;
}
const project = async (extra: Record<string, unknown> = {}) => pm.post("/v1/projects", { title: unique("Field work"), projectType: "Water pump", ...extra });
const stored = (id: string) => [...objects.keys()].filter((k) => k.startsWith(`vendors/${id}/`));

describe("vendor records", () => {
  it("needs only a name and a phone number, and gets the next vendor ID", async () => {
    const first = await vendor({ phone: "0300 1234567" });
    const second = await superAdmin.post(V, { name: "Second Vendor", phone: "+92 300 7654321" });
    expect(second.status).toBe(201);
    expect(first.vendorCode).toMatch(/^VN-\d{6}$/);
    expect(Number(second.body.vendorCode.slice(3))).toBe(Number(first.vendorCode.slice(3)) + 1);
    expect(first).toMatchObject({ phone: "0300 1234567", isActive: true, photo: null, cnicFront: null, bankName: null, projectCount: 0, projects: [], missing: ["photo", "cnic_front", "cnic_back", "bank"] });

    for (const [body, path] of [
      [{ phone: "0300 1234567" }, "name"],
      [{ name: "No Phone" }, "phone"],
      [{ name: "Bad Phone", phone: "abc" }, "phone"],
      [{ name: "Foreign Key", phone: "0300 1234567", photoKey: "vendors/x/photo/y/2560.webp" }, "photoKey"],
      [{ name: "Wrong Slot", phone: "0300 1234567", photoKey: `quarantine/vendors/cnic_front/${randomUUID()}` }, "photoKey"],
    ] as const) {
      const res = await admin.post(V, body);
      expect(res.status, path).toBe(422);
      expect(problem(res).errors?.map((e) => e.path)).toContain(path);
    }
  });

  it("keeps phone and account details encrypted, in the row and in the audit history", async () => {
    const v = await vendor({ phone: "0311 9998887", bankName: "Meezan Bank", accountTitle: "Secret Title", accountNumber: "PK36MEZN0001234567890123" });
    expect(v).toMatchObject({ bankName: "Meezan Bank", accountTitle: "Secret Title", accountNumber: "PK36MEZN0001234567890123", missing: ["photo", "cnic_front", "cnic_back"] });
    expect((await admin.patch(`${V}/${v.id}`, { accountNumber: "PK00CHANGED" })).body.accountNumber).toBe("PK00CHANGED");
    const [row] = await query<{ text: string }>("SELECT to_jsonb(v)::text AS text FROM vendors v WHERE id = $1", [v.id]);
    const history = await query<{ text: string; actor_id: string; action: string }>("SELECT (coalesce(old_data, '{}') || coalesce(new_data, '{}'))::text AS text, actor_id, action FROM audit_log WHERE table_name = 'vendors' AND record_id = $1", [v.id]);
    expect(history.map((h) => h.action)).toEqual(expect.arrayContaining(["INSERT", "UPDATE"]));
    expect(history.every((h) => h.actor_id === adminUser.id)).toBe(true);
    const text = JSON.stringify([row, history]);
    for (const secret of ["9998887", "Secret Title", "PK36MEZN", "PK00CHANGED"]) expect(text).not.toContain(secret);
  });

  it("saving a form without changing the bank details does not show them as changed", async () => {
    const same = { phone: "0311 5556667", accountTitle: "Same Title", accountNumber: "PK11SAME" };
    const v = await vendor(same);
    expect((await admin.patch(`${V}/${v.id}`, { ...same, name: "Renamed Vendor" })).status).toBe(200);
    expect((await admin.patch(`${V}/${v.id}`, { ...same, accountNumber: "PK22NEW" })).body.accountNumber).toBe("PK22NEW");
    expect((await admin.patch(`${V}/${v.id}`, { accountTitle: null })).body.accountTitle).toBeNull();
    const rows = await query<{ changed: string[] }>(
      `SELECT ARRAY(SELECT key FROM jsonb_each(new_data) WHERE value IS DISTINCT FROM old_data -> key AND key <> 'updated_at') AS changed
       FROM audit_log WHERE table_name = 'vendors' AND record_id = $1 AND action = 'UPDATE' ORDER BY id`,
      [v.id],
    );
    expect(rows.map((r) => r.changed)).toEqual([["name"], ["account_number_enc"], ["account_title_enc"]]);
  });

  it("publishes the three images without metadata, replaces and removes them, and leaves nothing behind", async () => {
    const [photoKey, cnicFrontKey, cnicBackKey] = [await upload("photo"), await upload("cnic_front"), await upload("cnic_back")];
    const v = await vendor({ photoKey, cnicFrontKey, cnicBackKey });
    expect(v.missing).toEqual(["bank"]);
    expect(v.cnicFront?.url).toMatch(new RegExp(`vendors/${v.id}/cnic_front/[0-9a-f-]{36}/2560\\.webp\\?expires=300`));
    expect(stored(v.id)).toHaveLength(9);
    for (const key of stored(v.id)) expect(objects.get(key)!.body.includes("PRIVATE-EXIF-MARKER")).toBe(false);
    for (const key of [photoKey, cnicFrontKey, cnicBackKey]) expect(objects.has(key)).toBe(false);

    const before = stored(v.id);
    const changed = (await admin.patch(`${V}/${v.id}`, { photoKey: await upload("photo"), cnicBackKey: null })).body as Vendor;
    expect(changed).toMatchObject({ cnicBack: null, missing: ["cnic_back", "bank"] });
    expect(changed.cnicFront).not.toBeNull();
    expect(stored(v.id)).toHaveLength(6);
    expect(stored(v.id).filter((k) => k.includes("/photo/") && before.includes(k))).toEqual([]);
  });

  it("refuses a file that is not an image, and publishes nothing when one of several is bad", async () => {
    const good = await upload("photo");
    const bad = await upload("cnic_front", Buffer.from("<script>not an image</script>"));
    const count = objects.size;
    const res = await admin.post(V, { name: "Bad File", phone: "0300 1234567", photoKey: good, cnicFrontKey: bad });
    expect(res.status).toBe(422);
    expect(problem(res).errors?.map((e) => e.path)).toEqual(["cnicFrontKey"]);
    // The uploads stay, so the form can be corrected and sent again.
    expect(objects.size).toBe(count);
    const missing = await admin.post(V, { name: "Never Uploaded", phone: "0300 1234567", photoKey: `quarantine/vendors/photo/${randomUUID()}` });
    expect(problem(missing).errors?.[0]?.path).toBe("photoKey");
    for (const body of [{ slot: "passport", mimeType: "image/jpeg", bytes: 10 }, { slot: "photo", mimeType: "image/gif", bytes: 10 }, { slot: "photo", mimeType: "image/png", bytes: 10 * 1024 * 1024 + 1 }]) {
      expect((await admin.post(`${V}/image-uploads`, body)).status).toBe(422);
    }
  });

  it("lists newest first in pages, and finds a vendor by name or ID", async () => {
    const name = unique("Findable");
    const a = await vendor({ name: `${name} A` });
    const b = await vendor({ name: `${name} B` });
    const list = async (q: string) => (await admin.get(`${V}?${q}`)).body as { data: VendorListItem[]; nextCursor: string | null };
    const page = await list(`search=${encodeURIComponent(name)}&limit=1`);
    expect(page.data.map((v) => v.id)).toEqual([b.id]);
    expect((await list(`search=${encodeURIComponent(name)}&limit=1&cursor=${encodeURIComponent(page.nextCursor!)}`)).data.map((v) => v.id)).toEqual([a.id]);
    expect((await list(`search=${a.vendorCode.toLowerCase()}`)).data.map((v) => v.id)).toEqual([a.id]);
    expect((await admin.patch(`${V}/${a.id}`, { isActive: false })).body.isActive).toBe(false);
    expect((await list(`search=${encodeURIComponent(name)}&active=true`)).data.map((v) => v.id)).toEqual([b.id]);
    expect((await admin.patch(`${V}/${randomUUID()}`, { name: "Nobody" })).status).toBe(404);
    expect((await admin.get(`${V}/${randomUUID()}`)).status).toBe(404);
  });
});

describe("who sees vendors", () => {
  it("only super admins and Manager Operations open or change them; opening one is recorded", async () => {
    const v = await vendor();
    for (const client of [finance, pm, viewer]) {
      for (const res of [
        await client.get(V),
        await client.get(`${V}/${v.id}`),
        await client.post(V, { name: "Not Allowed", phone: "0300 1234567" }),
        await client.patch(`${V}/${v.id}`, { name: "Not Allowed" }),
        await client.post(`${V}/image-uploads`, { slot: "photo", mimeType: "image/jpeg", bytes: 10 }),
      ]) expect(res.status).toBe(403);
    }
    for (const path of ["", `/${v.id}`, "/options"]) expect((await new Client().get(`${V}${path}`)).status).toBe(401);
    const views = async () => (await query("SELECT 1 FROM audit_log WHERE action = 'VIEW' AND table_name = 'vendors' AND record_id = $1", [v.id])).length;
    expect(await views()).toBe(0);
    const opened = await superAdmin.get(`${V}/${v.id}`);
    expect(opened.status).toBe(200);
    expect(opened.headers["cache-control"]).toContain("no-store");
    expect(await views()).toBe(1);
    // An open page reloads itself for fresh image links: still the same visit. Someone else is another.
    await superAdmin.get(`${V}/${v.id}`);
    expect(await views()).toBe(1);
    await admin.get(`${V}/${v.id}`);
    expect(await views()).toBe(2);
    const later = await vendor();
    await query("INSERT INTO audit_log (actor_id, action, table_name, record_id, occurred_at) VALUES ($1, 'VIEW', 'vendors', $2, now() - interval '31 minutes')", [adminUser.id, later.id]);
    await admin.get(`${V}/${later.id}`);
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'VIEW' AND record_id = $1", [later.id])).length).toBe(2);
  });

  it("other staff get exactly the ID and name, of vendors that are switched on", async () => {
    const on = await vendor({ bankName: "Hidden Bank" });
    const off = await vendor();
    await admin.patch(`${V}/${off.id}`, { isActive: false });
    for (const client of [pm, finance, viewer]) {
      const { data } = (await client.get(`${V}/options`)).body as { data: VendorRef[] };
      expect(data.find((v) => v.id === on.id)).toEqual({ id: on.id, vendorCode: on.vendorCode, name: on.name });
      expect(data.some((v) => v.id === off.id)).toBe(false);
    }
  });

  it("a donor sees nothing about the vendor of a project they fund", async () => {
    const v = await vendor({ name: unique("Hidden Contractor") });
    const email = `vendor-donor-${randomUUID()}@example.org`;
    const giver = (await finance.post("/v1/donors", { fullName: "Portal Donor", phone: uniquePhone(), email })).body as { id: string };
    const funded = (await project({ vendorId: v.id, estimatedCost: "500" })).body as Project;
    expect(funded.vendor?.id).toBe(v.id);
    const donation = await finance.post("/v1/donations", { donorId: giver.id, donationDate: "2026-09-01", amount: "500", projectId: funded.id }, { "Idempotency-Key": randomUUID() });
    expect(donation.status, JSON.stringify(donation.body)).toBe(201);
    // A completion report needs an "after" photo.
    const photo = await jpeg();
    const { key } = (await pm.post(`/v1/projects/${funded.id}/images/presign`, { mimeType: "image/jpeg", bytes: photo.length, stage: "after" })).body as ImagePresigned;
    await storage.put(key, photo, "image/jpeg");
    expect((await pm.post(`/v1/projects/${funded.id}/images/confirm`, { key })).status).toBe(202);
    await drainJobs();
    await approveWaiting(funded.id);
    expect((await pm.patch(`/v1/projects/${funded.id}`, { status: "completed" })).status).toBe(200);
    expect((await pm.post(`/v1/projects/${funded.id}/completion-report`, {})).status).toBe(202);
    await drainJobs();
    await query(
      "INSERT INTO donor_accounts (donor_id, full_name, email_enc, email_hash, mailbox_hash, password_hash, email_verified_at) VALUES ($1, 'Portal Donor', $2, $3, $4, $5, now())",
      [giver.id, encryptField(email), emailLookup(email), mailboxLookup(email), await hashPassword(PASSWORD)],
    );
    const donor = new Client();
    expect((await donor.post("/v1/donor-portal/auth/login", { email, password: PASSWORD })).status).toBe(200);
    const detail = await donor.get(`/v1/donor-portal/donations/${donation.body.id}`);
    expect(detail.body.projects).toHaveLength(1);
    const report = await donor.get(`/v1/donor-portal/projects/${funded.id}/completion-report`);
    expect(report.status).toBe(302);
    const list = await donor.get("/v1/donor-portal/donations");
    const published = [...objects.values()].filter((o) => o.contentType === "application/pdf").map((o) => o.body.toString("utf8"));
    expect(published.length).toBeGreaterThan(0);
    const seen = JSON.stringify([detail.body, list.body, report.body, report.text, published]);
    expect(seen).not.toContain(v.name);
    expect(seen).not.toContain(v.vendorCode);
    expect(seen).not.toContain(v.id);
    expect(seen).not.toMatch(/vendor/i);
    // A donor's session opens no staff route.
    expect((await donor.get(`${V}/options`)).status).toBe(401);
  });
});

describe("the vendor of a project", () => {
  it("is optional, can be changed and removed, and shows name and ID to all staff", async () => {
    const [a, b] = [await vendor(), await vendor()];
    const bare = await project();
    expect(bare.body.vendor).toBeNull();
    expect((await project({ vendorId: "" })).body.vendor).toBeNull();
    const made = await project({ vendorId: a.id });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const ref = { id: a.id, vendorCode: a.vendorCode, name: a.name };
    expect(made.body.vendor).toEqual(ref);
    const url = `/v1/projects/${made.body.id}`;
    expect((await viewer.get(url)).body.vendor).toEqual(ref);
    const listed = (await finance.get(`/v1/projects?search=${encodeURIComponent(made.body.title)}`)).body.data as Project[];
    expect(listed[0]?.vendor).toEqual(ref);
    expect((await admin.get(`${V}/${a.id}`)).body).toMatchObject({ projectCount: 1, projects: [{ id: made.body.id, projectCode: made.body.projectCode, status: "planned" }] });

    expect((await pm.patch(url, { vendorId: b.id })).body.vendor.id).toBe(b.id);
    expect((await pm.patch(url, { deploymentArea: "Badin" })).body.vendor.id).toBe(b.id);
    expect((await pm.patch(url, { vendorId: null })).body.vendor).toBeNull();
    expect((await finance.patch(url, { vendorId: a.id })).status).toBe(403);
  });

  it("must be a vendor that is switched on, but a project keeps one switched off later", async () => {
    const v = await vendor();
    const made = (await project({ vendorId: v.id })).body as Project;
    await admin.patch(`${V}/${v.id}`, { isActive: false });
    for (const vendorId of [v.id, randomUUID()]) {
      const res = await project({ vendorId });
      expect(res.status).toBe(422);
      expect(problem(res).errors?.map((e) => e.path)).toEqual(["vendorId"]);
    }
    const edited = await pm.patch(`/v1/projects/${made.id}`, { vendorId: v.id, deploymentArea: "Thatta" });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({ deploymentArea: "Thatta", vendor: { id: v.id } });
  });
});
