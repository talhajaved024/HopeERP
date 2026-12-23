/**
 * Who sees which records (owner's rules, 4 and 23 Dec 2026; migrations 0043, 0054, 0066). Finance, Manager
 * Operations and the super admin see all records, project managers share theirs, viewers see their own. The
 * rules for own records are tested with Finance and Manager Operations, switched to it first. With own records, a donation and everything on it belongs to whoever recorded the
 * donation, a donor to whoever added it. Donor names and codes and projects are shared.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntry, Donation, Donor, Lookups, NotificationList, Paginated, Payment, Receipt, RoleSummary } from "@hope/shared";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setStorage } from "../../src/lib/storage";
import { invalidateCatalog } from "../../src/modules/lookups/catalog";
import { Client, clientFor, memoryStorage, query, restoreDefaultScopes, slug, uniquePhone, type TestUser } from "../helpers";

const key = () => ({ "Idempotency-Key": randomUUID() });
const tag = randomUUID().slice(0, 8);
const email = `${randomUUID().slice(0, 12)}@contact.example.org`;
const phone = `+92 300 ${String(Date.now()).slice(-7)}`;

let financeA: Client;
let userA: TestUser;
let financeB: Client;
let userB: TestUser;
let manager: Client;
let viewer: Client;
let superAdmin: Client;
let donorA: Donor;
let donationA: Donation;
let paymentA: Payment;
let receiptA: string;
let projectId: string;
/** Read before this file changes anything. */
let defaults: { lookups: Lookups; financeScope: string; roles: RoleSummary[] };

async function setScope(role: string, dataScope: "all" | "role" | "own"): Promise<void> {
  const res = await superAdmin.patch(`/v1/admin/roles/${role}`, { dataScope });
  expect(res.status).toBe(200);
  invalidateCatalog();
}

const ids = (page: { data: { id: string }[] }) => page.data.map((row) => row.id);

beforeAll(async () => {
  setStorage(memoryStorage().storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  ({ client: financeA, user: userA } = await clientFor("finance"));
  ({ client: financeB, user: userB } = await clientFor("finance"));
  ({ client: manager } = await clientFor("admin"));
  ({ client: viewer } = await clientFor("viewer"));
  ({ client: superAdmin } = await clientFor("super_admin"));
  defaults = {
    lookups: (await superAdmin.get("/v1/lookups")).body as Lookups,
    financeScope: (await financeA.get("/v1/auth/me")).body.dataScope as string,
    roles: (await superAdmin.get("/v1/admin/roles")).body as RoleSummary[],
  };
  await setScope("finance", "own");
  await setScope("admin", "own");

  donorA = (await financeA.post("/v1/donors", { fullName: `Scoped Donor ${tag}`, email, phone })).body as Donor;
  const project = await superAdmin.post("/v1/projects", { title: `Scope project ${tag}`, projectType: "Water pump", estimatedCost: "5000" });
  projectId = project.body.id as string;
  const created = await financeA.post(
    "/v1/donations",
    { donorId: donorA.id, donationDate: "2026-12-01", amount: "3000", projectId,
      payment: { method: "cash", amount: "1000", paymentDate: "2026-12-01" } },
    key(),
  );
  expect(created.status).toBe(201);
  donationA = created.body as Donation;
  paymentA = (await financeA.get(`/v1/donations/${donationA.id}`)).body.payments[0] as Payment;
  const issued = await financeA.post("/v1/receipts", { donationId: donationA.id, email: false });
  expect(issued.status).toBe(202);
  receiptA = issued.body.receiptId as string;
});

// Other files share the database: leave every role as the migrations set it.
afterAll(restoreDefaultScopes);

describe("defaults (migrations 0043, 0054 and 0066)", () => {
  it("renames the administrator to Manager Operations; who sees all, shared and own records", async () => {
    const { lookups } = defaults;
    const scopes = Object.fromEntries(lookups.roles.map((r) => [r.code, r.dataScope]));
    expect(scopes).toEqual({ super_admin: "all", admin: "all", finance: "all", project_manager: "role", viewer: "own" });
    expect(lookups.roles.find((r) => r.code === "admin")?.label).toBe("Manager Operations");
    expect(lookups.statuses.data_scope.map((s) => s.code)).toEqual(["all", "own", "role"]);
    // An appointment, not a role to choose for a user: only Admin → Roles lists it.
    expect(defaults.roles.find((r) => r.code === "assistant_manager")).toMatchObject({ dataScope: "all", isSuper: false });
    expect(defaults.financeScope).toBe("all");
    expect((await financeA.get("/v1/auth/me")).body.dataScope).toBe("own");
    expect((await superAdmin.get("/v1/auth/me")).body.dataScope).toBe("all");
  });
});

describe("money records follow the donation's owner", () => {
  it("lists and opens only the caller's own donations, payments, receipts and allocations", async () => {
    const own = await financeB.post("/v1/donations", { donorId: donorA.id, donationDate: "2026-12-02", amount: "500" }, key());
    expect(own.status).toBe(201);

    const donations = (await financeB.get(`/v1/donations?donorId=${donorA.id}&limit=100`)).body as Paginated<Donation>;
    expect(ids(donations)).toEqual([own.body.id]);
    expect(ids((await financeA.get(`/v1/donations?donorId=${donorA.id}&limit=100`)).body)).toEqual([donationA.id]);
    expect(ids((await superAdmin.get(`/v1/donations?donorId=${donorA.id}&limit=100`)).body).sort()).toEqual([donationA.id, own.body.id].sort());

    expect((await financeB.get(`/v1/donations/${donationA.id}`)).status).toBe(404);
    expect((await financeB.get(`/v1/payments?donationId=${donationA.id}`)).body.data).toEqual([]);
    expect(ids((await financeA.get(`/v1/payments?donationId=${donationA.id}`)).body)).toEqual([paymentA.id]);
    expect((await financeB.get(`/v1/receipts?donationId=${donationA.id}`)).body.data).toEqual([]);
    expect((await financeB.get(`/v1/receipts/${receiptA}`)).status).toBe(404);
    expect((await financeB.get(`/v1/receipts/${receiptA}/preview`)).status).toBe(404);
    expect((await financeB.get(`/v1/receipts/${receiptA}/download`)).status).toBe(404);
    expect((await financeB.get(`/v1/allocations?projectId=${projectId}`)).body.data).toEqual([]);
    expect((await financeA.get(`/v1/allocations?projectId=${projectId}`)).body.data).toHaveLength(1);
    expect((await financeB.get(`/v1/donations/${donationA.id}/media`)).status).toBe(404);
  });

  it("refuses every change to someone else's money record as not found, and writes nothing", async () => {
    const before = await query<{ n: number }>("SELECT count(*)::int AS n FROM app.payments WHERE donation_id = $1", [donationA.id]);
    const attempts = [
      await financeB.patch(`/v1/donations/${donationA.id}`, { notes: "taken over" }),
      await financeB.post(`/v1/donations/${donationA.id}/payments`, { method: "cash", amount: "10", paymentDate: "2026-12-02" }, key()),
      await financeB.post(`/v1/payments/${paymentA.id}/reverse`, { reason: "not mine to reverse" }),
      await financeB.post("/v1/receipts", { donationId: donationA.id, email: false }),
      await financeB.post(`/v1/receipts/${receiptA}/void`, { reason: "not mine to void" }),
      await financeB.post(`/v1/receipts/${receiptA}/email`),
      await financeB.post("/v1/allocations", { donationId: donationA.id, projectId, amount: "10" }),
      await financeB.post(`/v1/donations/${donationA.id}/media/presign`, { mimeType: "image/jpeg", bytes: 1000 }),
    ];
    expect(attempts.map((res) => res.status)).toEqual(attempts.map(() => 404));
    expect(attempts.map(slug)).toEqual(attempts.map(() => "not-found"));
    const after = await query<{ n: number }>("SELECT count(*)::int AS n FROM app.payments WHERE donation_id = $1", [donationA.id]);
    expect(after).toEqual(before);
    const [row] = await query<{ notes: string | null }>("SELECT notes FROM app.donations WHERE id = $1", [donationA.id]);
    expect(row?.notes).toBeNull();
  });

  it("shows a Manager Operations user on own records only theirs too, and a super admin everything", async () => {
    expect((await manager.get(`/v1/donations/${donationA.id}`)).status).toBe(404);
    expect((await superAdmin.get(`/v1/donations/${donationA.id}`)).status).toBe(200);
    expect((await superAdmin.get(`/v1/receipts/${receiptA}`)).status).toBe(200);
  });

  it("keeps the dashboard's money figures to the caller's own donations", async () => {
    const outstanding = async (client: Client) =>
      ((await client.get("/v1/dashboard/summary")).body.currencies as { currency: string; outstanding: string }[])
        .find((c) => c.currency === "PKR")?.outstanding ?? "0.00";
    const { client: fresh } = await clientFor("finance");
    expect(await outstanding(fresh)).toBe("0.00");
    await fresh.post("/v1/donations", { donorId: donorA.id, donationDate: "2026-12-03", amount: "777" }, key());
    expect(await outstanding(fresh)).toBe("777.00");
  });

  it("exports only the caller's own rows", async () => {
    const res = await financeB.post("/v1/exports/donations", { format: "csv", filters: { donorId: donorA.id } });
    expect(res.status).toBe(200);
    const lines = res.text.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    expect(lines).toHaveLength(2);
    // Record Nos are small numbers now (from 1), so compare the Record No column, not the whole text.
    expect(lines.slice(1).map((line) => line.split(",")[0])).not.toContain(String(donationA.recordNo));
  });

  it("searches receipts only among the caller's own", async () => {
    const [row] = await query<{ receipt_no: string }>("SELECT receipt_no FROM app.receipts WHERE id = $1", [receiptA]);
    const term = encodeURIComponent(row?.receipt_no ?? "");
    expect((await financeB.get(`/v1/search?q=${term}`)).body.receipts).toEqual([]);
    expect((await financeA.get(`/v1/search?q=${term}`)).body.receipts).toHaveLength(1);
  });
});

describe("donors are shared by name; contacts and changes are the owner's", () => {
  it("lists every donor, with email and phone only for the person who added it", async () => {
    const forB = (await financeB.get(`/v1/donors/${donorA.id}`)).body as Donor;
    expect(forB).toMatchObject({ fullName: donorA.fullName, email: null, phone: null, mine: false });
    const forA = (await financeA.get(`/v1/donors/${donorA.id}`)).body as Donor;
    expect(forA).toMatchObject({ email, mine: true });
    expect(((await superAdmin.get(`/v1/donors/${donorA.id}`)).body as Donor).email).toBe(email);

    const listed = (await financeB.get(`/v1/donors?search=${encodeURIComponent(`Scoped Donor ${tag}`)}`)).body as Paginated<Donor>;
    expect(listed.data.map((d) => [d.id, d.email, d.mine])).toEqual([[donorA.id, null, false]]);
  });

  it("finds a donor by full email or phone only for its owner", async () => {
    expect(ids((await financeB.get(`/v1/donors?search=${encodeURIComponent(email)}`)).body)).toEqual([]);
    expect(ids((await financeB.get(`/v1/donors?search=${encodeURIComponent(phone)}`)).body)).toEqual([]);
    expect(ids((await financeA.get(`/v1/donors?search=${encodeURIComponent(email)}`)).body)).toEqual([donorA.id]);
  });

  it("lets only the owner change or remove the donor", async () => {
    const edit = await financeB.patch(`/v1/donors/${donorA.id}`, { city: "Elsewhere" });
    expect(edit.status).toBe(403);
    expect((await financeB.delete(`/v1/donors/${donorA.id}`)).status).toBe(403);
    expect((await financeA.patch(`/v1/donors/${donorA.id}`, { city: "Karachi" })).status).toBe(200);
  });

  it("shows on a donor's timeline only the caller's own donations", async () => {
    const events = (await financeB.get(`/v1/donors/${donorA.id}/timeline`)).body.events as { donationId?: string }[];
    expect(events.some((e) => e.donationId === donationA.id)).toBe(false);
    const own = (await financeA.get(`/v1/donors/${donorA.id}/timeline`)).body.events as { donationId?: string }[];
    expect(own.some((e) => e.donationId === donationA.id)).toBe(true);
  });

  it("hides the donor's address on a receipt from anyone who did not add the donor", async () => {
    const { client: c } = await clientFor("finance");
    const donation = await c.post("/v1/donations", { donorId: donorA.id, donationDate: "2026-12-02", amount: "200",
      payment: { method: "cash", amount: "200", paymentDate: "2026-12-02" } }, key());
    const issued = await c.post("/v1/receipts", { donationId: donation.body.id, email: false });
    const receipt = (await c.get(`/v1/receipts/${issued.body.receiptId}`)).body as Receipt;
    expect(receipt).toMatchObject({ donorEmail: null, donorHasEmail: true });
    expect(((await financeA.get(`/v1/receipts/${receiptA}`)).body as Receipt).donorEmail).toBe(email);
  });
});

describe("project managers share their records among themselves", () => {
  it("see, open and change each other's donors, donations and receipts, but nobody else's", async () => {
    const { client: ayesha } = await clientFor("project_manager");
    const { client: bilal } = await clientFor("project_manager");
    const shared = { fullName: `Shared Donor ${tag}`, email: `shared-${tag}@contact.example.org`, phone: uniquePhone() };
    const donor = (await ayesha.post("/v1/donors", shared)).body as Donor;
    const donation = (
      await ayesha.post(
        "/v1/donations",
        { donorId: donor.id, donationDate: "2026-12-05", amount: "1500", payment: { method: "cash", amount: "1500", paymentDate: "2026-12-05" } },
        key(),
      )
    ).body as Donation;
    const issued = await ayesha.post("/v1/receipts", { donationId: donation.id, email: false });

    expect((await bilal.get("/v1/auth/me")).body.dataScope).toBe("role");
    expect((await bilal.get(`/v1/donors/${donor.id}`)).body).toMatchObject({ email: shared.email, mine: true });
    expect(ids((await bilal.get(`/v1/donors?search=${encodeURIComponent(shared.phone)}`)).body)).toEqual([donor.id]);
    expect(ids((await bilal.get(`/v1/donations?donorId=${donor.id}`)).body)).toEqual([donation.id]);
    expect((await bilal.get(`/v1/receipts/${issued.body.receiptId}`)).status).toBe(200);
    expect((await bilal.patch(`/v1/donors/${donor.id}`, { city: "Multan" })).status).toBe(200);
    const months = (await bilal.get("/v1/dashboard/summary")).body.currencies as { currency: string; outstanding: string }[];
    expect(months.some((c) => c.currency === "PKR")).toBe(true);

    // Not Finance's records, and a role on own records doesn't see theirs.
    expect((await bilal.get(`/v1/donations/${donationA.id}`)).status).toBe(404);
    expect((await bilal.get(`/v1/donors/${donorA.id}`)).body).toMatchObject({ email: null, phone: null, mine: false });
    expect((await bilal.patch(`/v1/donors/${donorA.id}`, { city: "Multan" })).status).toBe(403);
    expect((await viewer.get(`/v1/donations/${donation.id}`)).status).toBe(404);
    expect((await financeB.get(`/v1/donations/${donation.id}`)).status).toBe(404);
  });

  it("keep seeing the records of a colleague who left", async () => {
    const { client: leaver, user } = await clientFor("project_manager");
    const donor = (await leaver.post("/v1/donors", { fullName: "Left Behind", phone: uniquePhone() })).body as Donor;
    expect((await superAdmin.patch(`/v1/admin/users/${user.id}`, { isActive: false })).status).toBe(200);
    const { client: colleague } = await clientFor("project_manager");
    expect((await colleague.get(`/v1/donors/${donor.id}`)).body.mine).toBe(true);
  });
});

describe("projects stay shared", () => {
  it("shows every project with its overall funding", async () => {
    const res = await financeB.get(`/v1/projects/${projectId}`);
    expect(res.status).toBe(200);
    expect(res.body.allocated).toBe("3000.00");
  });
});

describe("audit log and notifications", () => {
  it("hides history of other people's money records from a Manager Operations user", async () => {
    const forManager = (await manager.get(`/v1/admin/audit?recordId=${donationA.id}`)).body as Paginated<AuditEntry>;
    expect(forManager.data).toEqual([]);
    const forSuper = (await superAdmin.get(`/v1/admin/audit?recordId=${donationA.id}`)).body as Paginated<AuditEntry>;
    expect(forSuper.data.length).toBeGreaterThan(0);
  });

  it("notifies a role that sees its own records only about its own records", async () => {
    const bell = async (client: Client) => ((await client.get("/v1/notifications?limit=50")).body as NotificationList).data;
    expect((await bell(manager)).some((n) => n.href === `/donations/${donationA.id}`)).toBe(false);
    expect((await bell(superAdmin)).some((n) => n.href === `/donations/${donationA.id}`)).toBe(true);

    // A payment someone else records on the manager's own donation does reach the manager.
    const mine = await manager.post("/v1/donations", { donorId: donorA.id, donationDate: "2026-12-02", amount: "900" }, key());
    const paid = await superAdmin.post(`/v1/donations/${mine.body.id}/payments`, { method: "cash", amount: "100", paymentDate: "2026-12-02" }, key());
    expect(paid.status).toBe(201);
    expect((await bell(manager)).some((n) => n.kind === "payment_recorded" && n.href === `/donations/${mine.body.id}`)).toBe(true);
  });
});

describe("Admin → Roles", () => {
  it("is for super admins only", async () => {
    expect((await manager.get("/v1/admin/roles")).status).toBe(403);
    expect((await financeA.patch("/v1/admin/roles/viewer", { dataScope: "all" })).status).toBe(403);
    const roles = (await superAdmin.get("/v1/admin/roles")).body as RoleSummary[];
    expect(roles.find((r) => r.code === "admin")).toMatchObject({ label: "Manager Operations", dataScope: "own" });
    expect(roles.find((r) => r.code === "super_admin")?.permissions).toContain("roles:manage");
  });

  it("switches a role to all records and back, with an audit entry", async () => {
    expect((await viewer.get(`/v1/donations/${donationA.id}`)).status).toBe(404);
    await setScope("viewer", "all");
    expect((await viewer.get(`/v1/donations/${donationA.id}`)).status).toBe(200);
    expect(((await viewer.get(`/v1/donors/${donorA.id}`)).body as Donor).email).toBe(email);
    await setScope("viewer", "own");
    expect((await viewer.get(`/v1/donations/${donationA.id}`)).status).toBe(404);

    const entries = await query<{ new_data: { role: string; from: string; to: string } }>(
      "SELECT new_data FROM app.audit_log WHERE action = 'ROLE_SCOPE_CHANGED' AND new_data->>'role' = 'viewer' ORDER BY id DESC LIMIT 2",
    );
    expect(entries.map((e) => e.new_data.to)).toEqual(["own", "all"]);
  });

  it("never lets the super admin role see less than everything", async () => {
    const res = await superAdmin.patch("/v1/admin/roles/super_admin", { dataScope: "own" });
    expect(res.status).toBe(422);
    expect(slug(res)).toBe("super-sees-all");
    expect((await superAdmin.patch("/v1/admin/roles/nobody", { dataScope: "own" })).status).toBe(404);
  });
});

describe("impersonation views", () => {
  it("is open to a Manager Operations user only while their role sees all records", async () => {
    const target = await clientFor("finance");
    expect((await manager.get("/v1/auth/me")).body.canImpersonate).toBeUndefined();
    expect((await manager.post(`/v1/admin/users/${target.user.id}/impersonate`)).status).toBe(403);

    await setScope("admin", "all");
    expect((await manager.get("/v1/auth/me")).body.canImpersonate).toBe(true);
    const view = await manager.post(`/v1/admin/users/${target.user.id}/impersonate`);
    expect(view.status).toBe(201);

    // Switching back closes the open view on its next request.
    await setScope("admin", "own");
    expect((await manager.get(`/v1/view-as/${view.body.id}/donations`)).status).toBe(403);
  });

  it("gives a donation recorded in a super admin's view to the viewed user", async () => {
    const view = await superAdmin.post(`/v1/admin/users/${userB.id}/impersonate`);
    expect(view.status).toBe(201);
    const created = await superAdmin.post(
      `/v1/view-as/${view.body.id}/donations`,
      { donorId: donorA.id, donationDate: "2026-12-02", amount: "321" },
      key(),
    );
    expect(created.status).toBe(201);
    expect((await superAdmin.get(`/v1/view-as/${view.body.id}/donations/${created.body.id}`)).status).toBe(200);
    expect((await financeB.get(`/v1/donations/${created.body.id}`)).status).toBe(200);
    const [row] = await query<{ created_by: string }>("SELECT created_by FROM app.donations WHERE id = $1", [created.body.id]);
    expect(row?.created_by).toBe(userB.id);
    expect(userA.id).not.toBe(userB.id);
  });
});
