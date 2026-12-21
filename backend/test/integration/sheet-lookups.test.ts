/** Admin → Lookups, and the tracking sheet's donation fields (migration 0032). */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donation, DonationDetail, Donor, LookupItem, Lookups, Project } from "@hope/shared";
import { lookupCodeFrom } from "@hope/shared";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setStorage } from "../../src/lib/storage";
import { seeAllRecordsInThisFile, memoryStorage, Client, clientFor, completedProject, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let admin: Client;
let adminUser: TestUser;
let finance: Client;
let financeUser: TestUser;
let pm: Client;
let viewer: Client;

beforeAll(async () => {
  setStorage(memoryStorage().storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  ({ client: admin, user: adminUser } = await clientFor("admin"));
  ({ client: finance, user: financeUser } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: viewer } = await clientFor("viewer"));
});

const unique = (text: string) => `${text} ${randomUUID().slice(0, 8)}`;
const key = () => ({ "Idempotency-Key": randomUUID() });
const lookups = async (client = finance) => (await client.get("/v1/lookups")).body as Lookups;
const items = async (list: string) => ((await admin.get(`/v1/admin/lookups/${list}`)).body.data as LookupItem[]);

async function donor(overrides: Record<string, unknown> = {}): Promise<Donor> {
  const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Sheet Donor", ...overrides });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donor;
}

describe("Admin → Lookups", () => {
  it("adds an entry, which every form's list then offers", async () => {
    const label = unique("Orphan care");
    const created = await admin.post("/v1/admin/lookups/project_names", { label: `  ${label}  ` });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ label, isActive: true, bankName: null });
    expect(created.body.code).toBe(lookupCodeFrom(label));

    // Offered at once (the cache is cleared), last in the list.
    const names = (await lookups()).projectNames;
    expect(names.at(-1)).toEqual({ code: created.body.code, label });
    const [entry] = await query<{ actor_id: string; new_data: { label: string } }>(
      "SELECT actor_id, new_data FROM audit_log WHERE action = 'LOOKUP_ADDED' AND new_data->>'code' = $1",
      [created.body.code],
    );
    expect(entry).toMatchObject({ actor_id: adminUser.id, new_data: { label } });
  });

  it("refuses a name that is already in the list, whatever its case, and bad input", async () => {
    const label = unique("Winter relief");
    expect((await admin.post("/v1/admin/lookups/project_types", { label, projectCode: "gaza" })).status).toBe(201);
    const again = await admin.post("/v1/admin/lookups/project_types", { label: label.toUpperCase(), projectCode: "gaza" });
    expect(again.status).toBe(409);
    expect(problem(again).errors?.[0]?.path).toBe("label");

    expect((await admin.post("/v1/admin/lookups/project_types", { label: "x" })).status).toBe(422);
    expect((await admin.post("/v1/admin/lookups/project_types", { label: "y".repeat(81) })).status).toBe(422);
    expect((await admin.post("/v1/admin/lookups/nonsense", { label: "Anything" })).status).toBe(422);
    expect((await admin.patch("/v1/admin/lookups/project_types/does_not_exist", { label: "Anything" })).status).toBe(404);
  });

  it("gives two entries that would share a short name different ones", async () => {
    const stem = unique("Flood");
    const a = await admin.post("/v1/admin/lookups/donation_sources", { label: `${stem} appeal` });
    const b = await admin.post("/v1/admin/lookups/donation_sources", { label: `${stem}-appeal` });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.code).toBe(`${a.body.code}_2`);
  });

  it("renames and switches off an entry without touching what already uses it", async () => {
    const label = unique("Radio appeal");
    const source = (await admin.post("/v1/admin/lookups/donation_sources", { label })).body as LookupItem;
    const giver = await donor();
    const donation = (await finance.post("/v1/donations", { donorId: giver.id, donationDate: "2026-09-01", amount: "500", source: source.code }, key())).body as Donation;
    expect(donation).toMatchObject({ source: source.code, sourceLabel: label });

    const renamed = await admin.patch(`/v1/admin/lookups/donation_sources/${source.code}`, { label: `${label} (FM)`, isActive: false });
    expect(renamed.body).toMatchObject({ code: source.code, label: `${label} (FM)`, isActive: false });

    // No longer offered, and refused for new donations…
    expect((await lookups()).donationSources.some((s) => s.code === source.code)).toBe(false);
    const refused = await finance.post("/v1/donations", { donorId: giver.id, donationDate: "2026-09-01", amount: "500", source: source.code }, key());
    expect(refused.status).toBe(422);
    expect(problem(refused).errors?.[0]?.path).toBe("source");
    // …but the earlier donation keeps it, under its new wording. The management list still shows it.
    expect(((await finance.get(`/v1/donations/${donation.id}`)).body as DonationDetail).sourceLabel).toBe(`${label} (FM)`);
    expect((await items("donation_sources")).find((i) => i.code === source.code)?.isActive).toBe(false);
  });

  it("keeps bank details on Paid Via entries, and offers the entry as a payment method", async () => {
    const label = unique("Meezan");
    const created = await admin.post("/v1/admin/lookups/payment_methods", {
      label,
      bankName: "Meezan Bank",
      accountTitle: "HOPE Club Welfare",
      accountNumber: "PK36MEZN0001234567890123",
      details: "Main Boulevard branch",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ bankName: "Meezan Bank", accountTitle: "HOPE Club Welfare", accountNumber: "PK36MEZN0001234567890123" });

    const giver = await donor();
    const paid = await finance.post(
      "/v1/donations",
      { donorId: giver.id, donationDate: "2026-09-01", amount: "1000", payment: { method: created.body.code, amount: "1000", paymentDate: "2026-09-01", transactionRef: unique("TX") } },
      key(),
    );
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(paid.body).toMatchObject({ paidVia: created.body.code, status: "paid" });

    // Clearing a detail, and what the audit entry says: which fields changed, never an account number.
    const cleared = await admin.patch(`/v1/admin/lookups/payment_methods/${created.body.code}`, { accountNumber: "PK00NEW0000000000000001", details: null });
    expect(cleared.body).toMatchObject({ accountNumber: "PK00NEW0000000000000001", details: null });
    const [entry] = await query<{ new_data: Record<string, unknown> }>(
      "SELECT new_data FROM audit_log WHERE action = 'LOOKUP_CHANGED' AND new_data->>'code' = $1",
      [created.body.code],
    );
    expect(entry?.new_data.changed).toEqual(["accountNumber", "details"]);
    expect(JSON.stringify(entry?.new_data)).not.toContain("PK00NEW");
    // Other lists have no bank details, and ignore them.
    const plain = await admin.post("/v1/admin/lookups/project_types", { label: unique("Solar"), projectCode: "general", bankName: "Ignored Bank" });
    expect(plain.body.bankName).toBeNull();
  });

  it("is for administrators only", async () => {
    for (const client of [finance, pm, viewer]) {
      expect((await client.get("/v1/admin/lookups/project_names")).status).toBe(403);
      expect((await client.post("/v1/admin/lookups/project_names", { label: "Not allowed" })).status).toBe(403);
    }
    expect((await new Client().get("/v1/admin/lookups/project_names")).status).toBe(401);
    // Everyone signed in can read the active lists for their forms.
    expect((await lookups(viewer)).projectNames.length).toBeGreaterThan(0);
  });
});

describe("a project type belongs to a project (migration 0055)", () => {
  const add = async (list: string, label: string, projectCode?: string) => {
    const res = await admin.post(`/v1/admin/lookups/${list}`, { label, ...(projectCode ? { projectCode } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as LookupItem;
  };
  const parent = () => add("project_names", unique("Parent"));
  const create = (title: string, projectType?: string) => pm.post("/v1/projects", { title, ...(projectType === undefined ? {} : { projectType }) });
  const typeError = (res: Awaited<ReturnType<typeof create>>) => {
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(problem(res).errors?.map((e) => e.path)).toEqual(["projectType"]);
  };

  it("links the water types to Water, and tells every form which project a type belongs to", async () => {
    expect((await lookups()).projectTypes.find((t) => t.code === "water_bottles")).toEqual({ code: "water_bottles", label: "Water Bottles", projectCode: "water", serialSeries: null });
    expect((await items("project_types")).find((t) => t.code === "water_bottles")?.projectCode).toBe("water");
    // Lists without a parent answer null.
    expect((await items("project_names"))[0]?.projectCode).toBeNull();
  });

  it("a type needs a project that exists; its name is unique within that project only", async () => {
    const [a, b] = [await parent(), await parent()];
    for (const body of [{ label: "Solar pump" }, { label: "Solar pump", projectCode: "no_such_project" }]) {
      const refused = await admin.post("/v1/admin/lookups/project_types", body);
      expect(refused.status).toBe(422);
      expect(problem(refused).errors?.[0]?.path).toBe("projectCode");
    }
    const first = await add("project_types", "Solar pump", a.code);
    expect(first).toMatchObject({ projectCode: a.code, sortOrder: 0 });
    expect((await admin.post("/v1/admin/lookups/project_types", { label: "SOLAR pump", projectCode: a.code })).status).toBe(409);
    // The same name under another project is another entry, with its own short name and order.
    const second = await add("project_types", "Solar pump", b.code);
    expect(second.code).not.toBe(first.code);
    expect(second.sortOrder).toBe(0);
    expect((await add("project_types", "Hand pump", a.code)).sortOrder).toBe(1);
  });

  it("moves a type to another project, unless that project already has the name", async () => {
    const [a, b] = [await parent(), await parent()];
    const type = await add("project_types", "Tents", a.code);
    await add("project_types", "Blankets", b.code);
    const url = `/v1/admin/lookups/project_types/${type.code}`;
    expect((await admin.patch(url, { projectCode: b.code })).body).toMatchObject({ code: type.code, projectCode: b.code, sortOrder: 1 });
    const [entry] = await query<{ new_data: Record<string, unknown> }>("SELECT new_data FROM audit_log WHERE action = 'LOOKUP_CHANGED' AND new_data->>'code' = $1", [type.code]);
    expect(entry?.new_data).toMatchObject({ changed: ["projectCode"], projectCode: b.code });

    await add("project_types", "tents", a.code);
    expect((await admin.patch(url, { projectCode: a.code })).status).toBe(409);
    expect((await admin.patch(url, { projectCode: "no_such_project" })).status).toBe(422);
    expect((await admin.patch(url, { projectCode: null })).status).toBe(422);
  });

  it("links a type nobody has linked yet; until then no project offers it", async () => {
    const project = await parent();
    const code = `loose_${randomUUID().slice(0, 8)}`;
    await query("INSERT INTO project_types (code, label) VALUES ($1, $2)", [code, code]);
    expect((await items("project_types")).find((t) => t.code === code)?.projectCode).toBeNull();
    typeError(await create(project.label, code));
    expect((await admin.patch(`/v1/admin/lookups/project_types/${code}`, { projectCode: project.code })).status).toBe(200);
    expect((await create(project.label, code)).status).toBe(201);
  });

  it("a new project takes one of its own types, required when it has any", async () => {
    const [a, b] = [await parent(), await parent()];
    const mine = await add("project_types", "Boring", a.code);
    await add("project_types", "Ration bags", b.code);
    typeError(await create(a.label));
    typeError(await create(a.label, ""));
    typeError(await create(a.label, "Ration bags"));
    // Stored in the list's own wording.
    const made = await create(a.label, "bORING");
    expect(made.body).toMatchObject({ title: a.label, projectType: "Boring" });

    // Switched off: refused for new projects; the existing one keeps it and can still be edited.
    await add("project_types", "Hand pump", a.code);
    expect((await admin.patch(`/v1/admin/lookups/project_types/${mine.code}`, { isActive: false })).status).toBe(200);
    typeError(await create(a.label, "Boring"));
    const edited = await pm.patch(`/v1/projects/${made.body.id}`, { title: a.label, projectType: "Boring", deploymentArea: "Badin" });
    expect(edited.body).toMatchObject({ projectType: "Boring", deploymentArea: "Badin" });
    typeError(await pm.patch(`/v1/projects/${made.body.id}`, { projectType: null }));
  });

  it("a project without types is saved without one, everywhere it is shown", async () => {
    const [bare, typed] = [await parent(), await parent()];
    await add("project_types", "Wells", typed.code);
    typeError(await create(bare.label, "Wells"));
    const made = await create(bare.label);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((made.body as Project).projectType).toBeNull();
    expect((await finance.post("/v1/exports/projects", { format: "csv" })).status).toBe(200);

    // Changing the project asks for one of the new project's types.
    typeError(await pm.patch(`/v1/projects/${made.body.id}`, { title: typed.label }));
    expect((await pm.patch(`/v1/projects/${made.body.id}`, { title: typed.label, projectType: "Wells" })).body).toMatchObject({ projectType: "Wells" });
    typeError(await pm.patch(`/v1/projects/${made.body.id}`, { title: bare.label }));
    expect((await pm.patch(`/v1/projects/${made.body.id}`, { title: bare.label, projectType: null })).body.projectType).toBeNull();
  });

  it("a title outside the list keeps accepting any type, and still needs one", async () => {
    const title = unique("Old record");
    typeError(await create(title));
    expect((await create(title, "Anything")).body.projectType).toBe("Anything");
  });

  it("the receipt prints the project's type", async () => {
    const project = (await create("Water", "Water Bottles")).body as Project;
    const donation = await finance.post(
      "/v1/donations",
      { donorId: (await donor()).id, donationDate: "2026-09-09", amount: "100", projectId: project.id, payment: { method: "cash", amount: "100", paymentDate: "2026-09-09" } },
      key(),
    );
    const issued = await finance.post("/v1/receipts", { donationId: donation.body.id });
    expect(issued.status, JSON.stringify(issued.body)).toBe(202);
    expect((await finance.get(`/v1/receipts/${issued.body.receiptId}/preview`)).text).toContain("Water Bottles");
  });
});

describe("donations record what the tracking sheet records", () => {
  it("numbers donations in sequence from 1 (migration 0045), never from the sheet's numbering", async () => {
    const [seq] = await query<{ start_value: string; min_value: string }>(
      "SELECT start_value, min_value FROM pg_sequences WHERE schemaname = 'app' AND sequencename = 'donation_record_no_seq'",
    );
    expect(seq).toEqual({ start_value: "1", min_value: "1" });
    const [{ count }] = (await query<{ count: string }>("SELECT count(*) FROM app.donations")) as [{ count: string }];

    const giver = await donor();
    const first = (await finance.post("/v1/donations", { donorId: giver.id, donationDate: "2026-09-15", amount: "100" }, key())).body as Donation;
    const second = (await finance.post("/v1/donations", { donorId: giver.id, donationDate: "2026-09-15", amount: "100" }, key())).body as Donation;
    // Numbers are never reused (a refused insert can leave a gap), so the next one is above the count.
    expect(first.recordNo).toBeGreaterThan(Number(count));
    expect(second.recordNo).toBe(first.recordNo + 1);

    const found = (await finance.get(`/v1/donations?recordNo=${second.recordNo}`)).body.data as Donation[];
    expect(found.map((d) => d.id)).toEqual([second.id]);
    // A replayed request gets the same donation and the same number.
    const headers = key();
    const body = { donorId: giver.id, donationDate: "2026-09-15", amount: "100" };
    const once = (await finance.post("/v1/donations", body, headers)).body as Donation;
    expect(((await finance.post("/v1/donations", body, headers)).body as Donation).recordNo).toBe(once.recordNo);
  });

  it("stores every column of the sheet, and allocates the donation to the chosen project", async () => {
    const giver = await donor({ fullName: "Hina Iqbal", gender: "female", city: "Lahore", country: "PK", phone: uniquePhone() });
    expect(giver.gender).toBe("female");
    const project = (await pm.post("/v1/projects", { title: "Water", projectType: "Water Bottles", estimatedCost: "500000" })).body as Project;

    const res = await finance.post(
      "/v1/donations",
      {
        donorId: giver.id,
        donationDate: "2026-09-09",
        amount: "5000",
        purpose: "Clean water",
        beneficiaryName: "In memory of a parent",
        notes: "south 2x",
        paymentMode: "installment",
        source: "whatsapp_instagram",
        referenceCode: "DN-02",
        receivedVia: "0326-0000778",
        projectId: project.id,
        payment: { method: "hc_ubl", amount: "2000", paymentDate: "2026-09-08", transactionRef: unique("723807") },
      },
      key(),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body as Donation).toMatchObject({
      beneficiaryName: "In memory of a parent",
      notes: "south 2x",
      paymentMode: "installment",
      source: "whatsapp_instagram",
      sourceLabel: "WhatsApp - Instagram",
      referenceCode: "DN-02",
      receivedVia: "0326-0000778",
      projects: ["Water"],
      paidVia: "hc_ubl",
      receiptNo: null,
      recordedBy: "Test finance",
      // Outstanding is worked out, never typed.
      amountPaid: "2000.00",
      amountRemaining: "3000.00",
      status: "partially_paid",
      // The whole donation went to the project.
      amountAllocated: "5000.00",
      amountUnallocated: "0.00",
    });
    expect(((await viewer.get(`/v1/projects/${project.id}`)).body as Project).allocated).toBe("5000.00");

    const patched = await finance.patch(`/v1/donations/${res.body.id}`, { referenceCode: null, notes: "south 3x", source: "regular_donor" });
    expect(patched.body).toMatchObject({ referenceCode: null, notes: "south 3x", paymentMode: "installment", sourceLabel: "Regular donor" });
    expect((await finance.get("/v1/donations?source=regular_donor")).body.data.some((d: Donation) => d.id === res.body.id)).toBe(true);
  });

  it("saves nothing when the chosen project cannot take the money", async () => {
    const giver = await donor();
    const body = (projectId: string, extra: Record<string, unknown> = {}) => ({ donorId: giver.id, donationDate: "2026-09-09", amount: "700", projectId, ...extra });
    const before = (await finance.get(`/v1/donations?donorId=${giver.id}`)).body.data.length;

    const closed = await completedProject(pm, finance);
    const toClosed = await finance.post("/v1/donations", body(closed.id), key());
    expect(toClosed.status).toBe(422);
    expect(slug(toClosed)).toBe("project-closed");

    const dollars = (await pm.post("/v1/projects", { title: "Dollar project", projectType: "Solar", currency: "USD" })).body as Project;
    const mismatch = await finance.post("/v1/donations", body(dollars.id), key());
    expect(slug(mismatch)).toBe("currency-mismatch");
    expect(problem(mismatch).errors?.[0]?.path).toBe("projectId");

    expect((await finance.post("/v1/donations", body(randomUUID()), key())).status).toBe(422);
    expect((await finance.post("/v1/donations", body(closed.id, { paymentMode: "weekly" }), key())).status).toBe(422);
    expect((await finance.get(`/v1/donations?donorId=${giver.id}`)).body.data.length).toBe(before);
  });

  it("names who recorded a donation, but never a super admin to anyone else", async () => {
    const { client: superAdmin } = await clientFor("super_admin");
    const giver = await donor();
    const mine = (await finance.post("/v1/donations", { donorId: giver.id, donationDate: "2026-09-09", amount: "300" }, key())).body as Donation;
    expect(mine.recordedBy).toBe("Test finance");
    expect(financeUser.id).toBeTruthy();

    const theirs = (await superAdmin.post("/v1/donations", { donorId: giver.id, donationDate: "2026-09-09", amount: "300" }, key())).body as Donation;
    expect(theirs.recordedBy).toBe("Test super_admin");
    // Everyone else sees the donation, without the name of the super admin who recorded it.
    expect(((await finance.get(`/v1/donations/${theirs.id}`)).body as DonationDetail).recordedBy).toBeNull();
    const listed = (await finance.get(`/v1/donations?donorId=${giver.id}`)).body.data as Donation[];
    expect(listed.find((d) => d.id === theirs.id)?.recordedBy).toBeNull();
    expect(listed.find((d) => d.id === mine.id)?.recordedBy).toBe("Test finance");
  });

  it("records a donor's gender, and accepts only the listed values", async () => {
    const created = await donor({ gender: "male" });
    expect(created.gender).toBe("male");
    expect((await finance.patch(`/v1/donors/${created.id}`, { gender: null })).body.gender).toBeNull();
    expect((await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Bad Gender", gender: "unknown" })).status).toBe(422);
    expect((await donor()).gender).toBeNull();
  });
});
