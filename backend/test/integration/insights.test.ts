/** Build plan M6 — dashboard summary, global search, exports and the audit log. */
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import type { AuditEntry, DashboardSummary, Donor, Project, SearchResults } from "@hope/shared";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setStorage } from "../../src/lib/storage";
import { drainJobs } from "../../src/jobs/queue";
import { refreshDashboard } from "../../src/modules/dashboard/service";
import { csvCell, neutralizeFormula } from "../../src/modules/exports/service";
import { seeAllRecordsInThisFile, Client, clientFor, completedProject, memoryStorage, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let admin: Client;
let finance: Client;
let financeUser: TestUser;
let pm: Client;
let viewer: Client;
const tag = randomUUID().slice(0, 8);

beforeAll(async () => {
  setStorage(memoryStorage().storage);
  setPdfRenderer(async (html) => Buffer.from(html));
  ({ client: admin } = await clientFor("admin"));
  ({ client: finance, user: financeUser } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: viewer } = await clientFor("viewer"));
});

async function createDonor(fullName: string, extra: Record<string, unknown> = {}): Promise<Donor> {
  const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donor;
}

async function createDonation(donorId: string, amount: string, currency: string, paid?: string, date?: string) {
  const res = await finance.post(
    "/v1/donations",
    {
      donorId,
      donationDate: date ?? new Date().toISOString().slice(0, 10),
      amount,
      currency,
      ...(paid ? { payment: { method: "cash", amount: paid, paymentDate: new Date().toISOString().slice(0, 10) } } : {}),
    },
    { "Idempotency-Key": randomUUID() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

describe("GET /v1/dashboard/summary", () => {
  it("reports per-currency figures from the refreshed view, live outstanding and the project pipeline", async () => {
    // A currency nobody else in the test run uses, so the figures are exactly ours.
    const currency = "XTS";
    const donor = await createDonor(`Dashboard Donor ${tag}`);
    await createDonation(donor.id, "1000", currency, "400");
    await createDonation(donor.id, "500", currency, "500");
    await createDonation(donor.id, "250", currency);

    const first = await viewer.get("/v1/dashboard/summary");
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const before = first.body as DashboardSummary;
    // Outstanding is live even before the view is refreshed.
    expect(before.currencies.find((c) => c.currency === currency)).toMatchObject({
      outstanding: "850.00",
      outstandingDonations: 2,
      collectedThisMonth: "0.00",
    });

    await refreshDashboard();
    const res = await viewer.get("/v1/dashboard/summary");
    expect(res.status).toBe(200);
    const summary = res.body as DashboardSummary;
    expect(new Date(summary.asOf).getTime()).toBeGreaterThan(new Date(before.asOf).getTime());

    const mine = summary.currencies.find((c) => c.currency === currency)!;
    expect(mine).toMatchObject({
      collectedThisMonth: "900.00",
      collectedLastMonth: "0.00",
      outstanding: "850.00",
      outstandingDonations: 2,
    });
    expect(mine.monthly).toHaveLength(6);
    expect(mine.monthly[5]).toMatchObject({ pledged: "1750.00", collected: "900.00", donations: 3 });
    expect(mine.monthly[5]!.month).toBe(`${new Date().toISOString().slice(0, 7)}-01`);
    expect(mine.monthly.slice(0, 5).every((m) => m.pledged === "0.00" && m.donations === 0)).toBe(true);

    // Pipeline and families are live counts.
    const project = await completedProject(pm, finance, { title: `Dash ${tag}`, projectType: "Solar" });
    await pm.post(`/v1/projects/${project.id}/beneficiaries`, { familyCount: 7 });
    const after = (await viewer.get("/v1/dashboard/summary")).body as DashboardSummary;
    expect(after.pipeline.completed).toBe(summary.pipeline.completed + 1);
    expect(after.familiesServed).toBe(summary.familiesServed + 7);
    expect(after.activeProjects).toBe(after.pipeline.funded + after.pipeline.in_progress);
    expect(Object.keys(after.pipeline).sort()).toEqual(["cancelled", "completed", "funded", "in_progress", "planned"]);
  });

  it("the application role can refresh the view only through the function", async () => {
    await expect(query("REFRESH MATERIALIZED VIEW mv_dashboard_monthly")).rejects.toThrow(/must be owner|permission denied/);
    await expect(query("UPDATE dashboard_refreshes SET refreshed_at = now()")).rejects.toThrow(/permission denied/);
    await expect(query("SELECT app.refresh_dashboard()")).resolves.toHaveLength(1);
  });

  it("401 without a session", async () => {
    expect((await new Client().get("/v1/dashboard/summary")).status).toBe(401);
  });
});

describe("GET /v1/search", () => {
  let donor: Donor;
  let project: Project;
  let receiptNo: string;

  beforeAll(async () => {
    donor = await createDonor(`Zarmeena ${tag} Searchable`);
    project = (await pm.post("/v1/projects", { title: `Zarmeena ${tag} well`, projectType: "Water pump" })).body as Project;
    const donation = await createDonation(donor.id, "100", "PKR", "100");
    const issued = await finance.post("/v1/receipts", { donationId: donation.id });
    expect(issued.status).toBe(202);
    receiptNo = issued.body.receiptNo as string;
    await drainJobs();
  });

  it("finds donors, projects and receipts by name, code and number", async () => {
    const byName = (await finance.get(`/v1/search?q=${encodeURIComponent(`Zarmeena ${tag}`)}`)).body as SearchResults;
    expect(byName.donors).toEqual([{ id: donor.id, donorCode: donor.donorCode, fullName: donor.fullName }]);
    expect(byName.projects).toEqual([
      { id: project.id, projectCode: project.projectCode, title: project.title, status: "planned" },
    ]);
    expect(byName.receipts.map((r) => r.receiptNo)).toEqual([receiptNo]);

    const byCode = (await finance.get(`/v1/search?q=${project.projectCode}`)).body as SearchResults;
    expect(byCode.projects.map((p) => p.id)).toEqual([project.id]);
    const byNumber = (await finance.get(`/v1/search?q=${receiptNo}`)).body as SearchResults;
    expect(byNumber.receipts).toEqual([
      { id: expect.any(String), receiptNo, donorName: donor.fullName, status: "issued", donationId: expect.any(String) },
    ]);
  });

  it("returns at most five of each kind and only what the role may list", async () => {
    for (let i = 0; i < 6; i++) await createDonor(`Bulk ${tag} donor ${i}`);
    const many = (await viewer.get(`/v1/search?q=${encodeURIComponent(`Bulk ${tag}`)}`)).body as SearchResults;
    expect(many.donors).toHaveLength(5);

    // A viewer cannot list receipts, so search does not reveal them either.
    for (const client of [viewer]) {
      const results = (await client.get(`/v1/search?q=${receiptNo}`)).body as SearchResults;
      expect(results.receipts).toEqual([]);
    }
  });

  it("422 for a query shorter than two characters; wildcards are literal; 401 without a session", async () => {
    expect((await finance.get("/v1/search?q=a")).status).toBe(422);
    expect((await finance.get("/v1/search")).status).toBe(422);
    const wild = (await finance.get(`/v1/search?q=${encodeURIComponent("%_%_%_%_%_%_%")}`)).body as SearchResults;
    expect(wild).toEqual({ donors: [], projects: [], receipts: [] });
    expect((await new Client().get("/v1/search?q=abc")).status).toBe(401);
  });
});

describe("POST /v1/exports/:resource", () => {
  it("formula cells are neutralised and CSV is quoted correctly", () => {
    for (const dangerous of ["=1+1", "+92 300 1234567", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"]) {
      expect(neutralizeFormula(dangerous)).toBe(`'${dangerous}`);
    }
    expect(neutralizeFormula("Ali Khan")).toBe("Ali Khan");
    expect(csvCell('He said "hi", twice')).toBe('"He said ""hi"", twice"');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(42)).toBe("42");
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe('"\'=HYPERLINK(""http://evil"",""x"")"');
  });

  it("streams the filtered list as CSV across pages, with a download name and an audit entry", async () => {
    const city = `Export-${tag}`;
    for (let i = 0; i < 103; i++) {
      await createDonor(i === 0 ? "=cmd|' /C calc'!A0" : `Export donor ${i}`, { city, phone: uniquePhone() });
    }
    await createDonor("Other city donor", { city: `Elsewhere-${tag}` });

    const res = await finance.post("/v1/exports/donors", { format: "csv", filters: { city } });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="hope-donors-\d{4}-\d{2}-\d{2}\.csv"$/);

    const lines = res.text.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    expect(lines[0]).toBe("Donor code,Full name,Email,Phone,City,Country,Notes,Added");
    // 103 donors = two keyset pages of 100; none skipped, none repeated, other cities excluded.
    expect(lines).toHaveLength(104);
    expect(new Set(lines.slice(1).map((l) => l.split(",")[0])).size).toBe(103);
    expect(res.text).not.toContain("Other city donor");
    // The injected formula and the phone numbers are inert text.
    expect(res.text).toContain(`'=cmd|' /C calc'!A0`);
    expect(lines.slice(1).every((l) => l.includes("'+92 3"))).toBe(true);

    const [entry] = await query<{ new_data: { resource: string; format: string; rows: number } }>(
      "SELECT new_data FROM audit_log WHERE action = 'EXPORT_RUN' AND actor_id = $1 ORDER BY id DESC LIMIT 1",
      [financeUser.id],
    );
    expect(entry?.new_data).toMatchObject({ resource: "donors", format: "csv", rows: 103 });
  });

  it("writes a real XLSX with money as numbers", async () => {
    const donor = await createDonor(`Xlsx ${tag}`);
    await createDonation(donor.id, "1234.50", "PKR", "234.50", "2026-02-03");
    const res = await finance
      .send("post", "/v1/exports/donations", { format: "xlsx", filters: { donorId: donor.id } })
      .then((r) => r);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("spreadsheetml.sheet");

    const binary = await binaryExport(finance, "/v1/exports/donations", { format: "xlsx", filters: { donorId: donor.id } });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(binary as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("donations")!;
    const header = (sheet.getRow(1).values as unknown[]).slice(1);
    expect(header).toEqual([
      "Record No", "Donation date", "Donor code", "Donor", "Campaign", "Currency", "Amount", "Paid", "Outstanding", "Allocated", "Status", "Purpose",
      // The tracking sheet's columns.
      "Project", "Given for", "Payment mode", "Beneficiary name", "Source", "Reference code", "Via HopeClub number", "Receipt", "Representative", "Notes",
    ]);
    const row = (sheet.getRow(2).values as unknown[]).slice(1);
    expect(String(row[0])).toMatch(/^[1-9]\d*$/);
    expect(row.slice(1, 4)).toEqual(["2026-02-03", donor.donorCode, donor.fullName]);
    // Status names come from the database (app.status_labels), not the raw code.
    expect(row.slice(5, 11)).toEqual(["PKR", 1234.5, 234.5, 1000, 0, "Partial"]);
    expect(sheet.rowCount).toBe(2);
  });

  it("needs exports:run and the right to list the resource; 422 for bad input", async () => {
    expect((await viewer.post("/v1/exports/donors", {})).status).toBe(403);
    // A viewer exports nothing; a project manager may export receipts too (their own, by scope).
    expect((await pm.post("/v1/exports/projects", {})).status).toBe(200);
    expect((await pm.post("/v1/exports/receipts", {})).status).toBe(200);
    expect((await viewer.post("/v1/exports/receipts", {})).status).toBe(403);
    expect((await finance.post("/v1/exports/receipts", {})).status).toBe(200);

    expect((await finance.post("/v1/exports/users", {})).status).toBe(422);
    expect((await finance.post("/v1/exports/donors", { format: "pdf" })).status).toBe(422);
    const badFilter = await finance.post("/v1/exports/donations", { filters: { status: "nonsense" } });
    expect(badFilter.status).toBe(422);
    expect(slug(badFilter)).toBe("validation-failed");
    expect(problem(badFilter).errors?.[0]?.path).toBe("status");
    expect((await new Client().post("/v1/exports/donors", {})).status).toBe(403); // CSRF first
  });
});

describe("GET /v1/admin/audit", () => {
  it("lists changes newest first with the actor, filterable by table, record, action and date", async () => {
    const donor = await createDonor(`Audited ${tag}`);
    await finance.patch(`/v1/donors/${donor.id}`, { city: "Multan" });

    const res = await admin.get(`/v1/admin/audit?table=donors&recordId=${donor.id}`);
    expect(res.status).toBe(200);
    const entries = res.body.data as AuditEntry[];
    expect(entries.map((e) => e.action)).toEqual(["UPDATE", "INSERT"]);
    expect(entries[0]).toMatchObject({
      actorId: financeUser.id,
      actorName: "Test finance",
      tableName: "donors",
      recordId: donor.id,
      ipAddress: finance.ip,
    });
    expect(entries[0]!.oldData).toMatchObject({ city: null });
    expect(entries[0]!.newData).toMatchObject({ city: "Multan" });
    expect(entries[1]!.oldData).toBeNull();

    const onlyInserts = await admin.get(`/v1/admin/audit?recordId=${donor.id}&action=insert`);
    expect((onlyInserts.body.data as AuditEntry[]).map((e) => e.action)).toEqual(["INSERT"]);

    const today = new Date().toISOString().slice(0, 10);
    expect((await admin.get(`/v1/admin/audit?recordId=${donor.id}&from=${today}&to=${today}`)).body.data).toHaveLength(2);
    expect((await admin.get(`/v1/admin/audit?recordId=${donor.id}&to=2020-01-01`)).body.data).toEqual([]);
  });

  it("paginates with signed cursors and never exposes secrets", async () => {
    const first = await admin.get(`/v1/admin/audit?actorId=${financeUser.id}&limit=3`);
    expect(first.body.data).toHaveLength(3);
    const second = await admin.get(
      `/v1/admin/audit?actorId=${financeUser.id}&limit=3&cursor=${encodeURIComponent(String(first.body.nextCursor))}`,
    );
    const ids = [...first.body.data, ...second.body.data].map((e: AuditEntry) => e.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(new Set(ids).size).toBe(ids.length);

    // The finance user's own row snapshot contains the (encrypted) TOTP secret column.
    const users = await admin.get(`/v1/admin/audit?table=users&recordId=${financeUser.id}`);
    const snapshots = (users.body.data as AuditEntry[]).flatMap((e) => [e.oldData, e.newData]).filter(Boolean);
    expect(snapshots.length).toBeGreaterThan(0);
    for (const snapshot of snapshots) {
      expect(snapshot).not.toHaveProperty("password_hash");
      expect([null, "[redacted]"]).toContain(snapshot!.totp_secret_enc);
    }
  });

  it("is admin-only; 422 for bad filters", async () => {
    for (const client of [finance, pm, viewer]) expect((await client.get("/v1/admin/audit")).status).toBe(403);
    expect((await new Client().get("/v1/admin/audit")).status).toBe(401);
    expect((await admin.get("/v1/admin/audit?recordId=nope")).status).toBe(422);
    expect((await admin.get("/v1/admin/audit?from=yesterday")).status).toBe(422);
  });
});

/** supertest buffers binary bodies only when asked to. */
async function binaryExport(client: Client, path: string, body: unknown): Promise<Buffer> {
  const { default: request } = await import("supertest");
  const { app, ORIGIN } = await import("../helpers");
  const { COOKIE_CSRF, CSRF_HEADER } = await import("@hope/shared");
  const res = await request(app)
    .post(path)
    .set("Origin", ORIGIN)
    .set("X-Forwarded-For", client.ip)
    .set("Cookie", [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; "))
    .set(CSRF_HEADER, client.cookies.get(COOKIE_CSRF) ?? "")
    .send(body as object)
    .buffer(true)
    .parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => done(null, Buffer.concat(chunks)));
    });
  return res.body as Buffer;
}
