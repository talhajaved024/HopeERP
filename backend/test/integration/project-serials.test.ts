/** Project serials FH01178-026 (migrations 0057 and 0058): series, numbers, donor count, starting numbers. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { serialSearch, serialSeriesFor, type Project, type ProjectSeriesInfo } from "@hope/shared";
import { type Client, clientFor, fundProject, problem, query, seeAllRecordsInThisFile, uniquePhone } from "../helpers";

seeAllRecordsInThisFile();

const S = "/v1/admin/project-series";
const yy = `-0${String(new Date().getFullYear() % 100).padStart(2, "0")}`;
const name = `Pumps ${randomUUID().slice(0, 8)}`;
let admin: Client;
let pm: Client;
let finance: Client;
let nameCode: string;

const series = async () => (await admin.get(S)).body.data as ProjectSeriesInfo[];
const seriesOf = async (code: string) => (await series()).find((s) => s.code === code)!;
const add = (projectType: string, extra: Record<string, unknown> = {}) =>
  pm.post("/v1/projects", { title: name, projectType, estimatedCost: "1000", ...extra });
async function project(projectType: string): Promise<Project> {
  const res = await add(projectType);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Project;
}
const codeOf = async (id: string) => (await pm.get(`/v1/projects/${id}`)).body.projectCode as string;

async function donation(donorId?: string): Promise<{ id: string; donorId: string }> {
  donorId ??= (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Serial Donor" })).body.id as string;
  const res = await finance.post("/v1/donations", { donorId, donationDate: "2026-08-03", amount: "500" }, { "Idempotency-Key": randomUUID() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.id, donorId };
}
const allocate = (donationId: string, projectId: string, amount = "100") => finance.post("/v1/allocations", { donationId, projectId, amount });

beforeAll(async () => {
  ({ client: admin } = await clientFor("admin"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  nameCode = (await admin.post("/v1/admin/lookups/project_names", { label: name })).body.code;
  for (const label of ["H-Full", "H-Half", "M-Full", "M-Half", "Solar", "Tents"]) {
    const res = await admin.post("/v1/admin/lookups/project_types", { label, projectCode: nameCode });
    expect(res.body.serialSeries, label).toBe(serialSeriesFor(label));
  }
});

describe("project serials", () => {
  it("offers the owner's five types, not linked to a project yet", async () => {
    const rows = await query("SELECT label, serial_series FROM project_types WHERE code IN ('h_full','h_half','m_full','m_half','solar') ORDER BY sort_order");
    expect(rows.map((r) => [r.label, r.serial_series])).toEqual([["H-Full", "H"], ["H-Half", "H"], ["M-Full", "M"], ["M-Half", "M"], ["Solar", "S"]]);
  });

  it("continues from the last numbers in the club's Excel file", async () => {
    expect((await series()).map((s) => [s.prefix, s.lastNumber, s.nextSerial])).toEqual([
      ["FH", 183, `FH00184${yy}`],
      ["FM", 1060, `FM001061${yy}`],
      ["FS", 50, `FS0051${yy}`],
    ]);
  });

  it("gives no serial while a series has no starting number", async () => {
    await query("UPDATE project_series SET last_number = NULL");
    expect(await seriesOf("H")).toEqual({ code: "H", prefix: "FH", lastNumber: null, highestUsed: null, nextSerial: null });
    const refused = await add("H-Full");
    expect(refused.status).toBe(422);
    expect(problem(refused).errors?.[0]).toMatchObject({ path: "projectType", message: expect.stringMatching(/FH serials have no starting number/) });

    const set = await admin.patch(`${S}/H`, { lastNumber: 177 });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body).toEqual({ code: "H", prefix: "FH", lastNumber: 177, highestUsed: null, nextSerial: `FH00178${yy}` });
    expect((await admin.patch(`${S}/M`, { lastNumber: 0 })).body.nextSerial).toBe(`FM0001${yy}`);
    expect((await admin.patch(`${S}/S`, { lastNumber: 1234 })).body.nextSerial).toBe(`FS001235${yy}`);
    const log = await query("SELECT new_data FROM audit_log WHERE action = 'PROJECT_SERIES_SET' ORDER BY id LIMIT 1");
    expect(log[0]?.new_data).toEqual({ series: "FH", from: null, to: 177 });
  });

  it("numbers Full and Half together, and H, M and Solar apart; other types keep HP codes", async () => {
    expect((await project("H-Full")).projectCode).toBe(`FH00178${yy}`);
    expect((await project("H-Half")).projectCode).toBe(`FH00179${yy}`);
    expect((await project("M-Half")).projectCode).toBe(`FM0001${yy}`);
    expect((await project("Solar")).projectCode).toBe(`FS001235${yy}`);
    expect((await project("Tents")).projectCode).toMatch(/^HP-\d{4}-\d{4}$/);
  });

  it("gives no number twice, and loses none, when projects are added at the same moment", async () => {
    const from = (await seriesOf("M")).lastNumber!;
    const made = await Promise.all(Array.from({ length: 6 }, () => project("M-Full")));
    expect(made.map((p) => p.projectCode).sort()).toEqual(Array.from({ length: 6 }, (_, i) => `FM00${String(from + 1 + i).padStart(2, "0")}${yy}`));
    // A refused project uses no number.
    expect((await add("M-Full", { vendorId: randomUUID() })).status).toBe(422);
    expect((await seriesOf("M")).lastNumber).toBe(from + 6);
  });

  it("counts each donor once as their donations are attached; the number stays", async () => {
    const p = await project("H-Full");
    const serial = (donors: string) => p.projectCode.replace(/^FH00/, `FH${donors}`);
    const first = await donation();
    const allocation = await allocate(first.id, p.id);
    expect(allocation.status).toBe(201);
    expect(allocation.body.projectCode).toBe(serial("01"));
    expect((await allocate((await donation(first.donorId)).id, p.id)).status).toBe(201);
    expect(await codeOf(p.id)).toBe(serial("01")); // same donor again
    // Two new donors at the same moment.
    const [a, b] = [await donation(), await donation()];
    expect((await Promise.all([allocate(a.id, p.id), allocate(b.id, p.id)])).map((r) => r.status)).toEqual([201, 201]);
    expect(await codeOf(p.id)).toBe(serial("03"));
  });

  it("finds a project by a serial printed before more donors joined", async () => {
    const p = await project("H-Full");
    await fundProject(finance, p.id);
    for (const search of [p.projectCode, await codeOf(p.id), p.projectCode.slice(0, -4).toLowerCase()]) {
      const found = await pm.get(`/v1/projects?search=${encodeURIComponent(search)}`);
      expect(found.body.data.map((x: Project) => x.id), search).toContain(p.id);
    }
  });

  it("lets Full become Half, but keeps a project in its series; HP projects keep their code", async () => {
    const p = await project("H-Full");
    const half = await pm.patch(`/v1/projects/${p.id}`, { projectType: "H-Half" });
    expect(half.status).toBe(200);
    expect(half.body).toMatchObject({ projectType: "H-Half", projectCode: p.projectCode });
    for (const projectType of ["M-Full", "Solar", "Tents"]) {
      const moved = await pm.patch(`/v1/projects/${p.id}`, { projectType });
      expect(moved.status, projectType).toBe(422);
      expect(problem(moved).errors?.[0]?.path).toBe("projectType");
    }
    const plain = await project("Tents");
    expect((await pm.patch(`/v1/projects/${plain.id}`, { projectType: "H-Full" })).body.projectCode).toBe(plain.projectCode);
  });

  it("two projects whose serials read the same are both kept, with different report numbers", async () => {
    // 10 donors on number 1178 and 101 donors on number 178 both read FH101178.
    const [row] = await query("SELECT project_serial('H', 10, 1178, 2026) AS a, project_serial('H', 101, 178, 2026) AS b, project_serial('S', 1, 7, 2126) AS c");
    expect(row).toEqual({ a: "FH101178-026", b: "FH101178-026", c: "FS0107-026" });
    const add2 = (no: number) =>
      query("INSERT INTO projects (project_code, title, serial_series, serial_no, serial_year) VALUES ('FH101178-026', 'Same text', 'H', $1, 2026) RETURNING id", [no]);
    await add2(500_178);
    await add2(501_178);
    await expect(add2(501_178)).rejects.toThrow(/projects_serial_uq/);
  });

  it("the starting number: administrators only, never below a number in use", async () => {
    const h = await seriesOf("H");
    expect(h.highestUsed).toBe(501_178);
    const low = await admin.patch(`${S}/H`, { lastNumber: 501_177 });
    expect(low.status).toBe(422);
    expect(problem(low).errors?.[0]).toMatchObject({ path: "lastNumber", message: expect.stringContaining("501178") });
    for (const lastNumber of [-1, 1.5, "", null, 1_000_000]) expect((await admin.patch(`${S}/M`, { lastNumber })).status, String(lastNumber)).toBe(422);
    expect((await admin.patch(`${S}/X`, { lastNumber: 1 })).status).toBe(422);
    for (const client of [pm, finance]) {
      expect((await client.get(S)).status).toBe(403);
      expect((await client.patch(`${S}/M`, { lastNumber: 900 })).status).toBe(403);
    }
  });

  it("a type's series can be changed in Lookups, for projects added from then on", async () => {
    const type = await admin.post("/v1/admin/lookups/project_types", { label: "Deep well", projectCode: nameCode, serialSeries: "M" });
    expect(type.body.serialSeries).toBe("M");
    const p = await project("Deep well");
    expect(p.projectCode).toMatch(/^FM00/);
    const url = `/v1/admin/lookups/project_types/${type.body.code}`;
    expect((await admin.patch(url, { serialSeries: null })).body.serialSeries).toBeNull();
    expect((await project("Deep well")).projectCode).toMatch(/^HP-/);
    expect(await codeOf(p.id)).toBe(p.projectCode);
  });
});

describe("shared serial helpers", () => {
  it("reads the series from a type's name and a serial from a search", () => {
    expect(["H-Full", "h half", "MFull", " Solar ", "Solar pump", "Water Pump", "Half"].map(serialSeriesFor)).toEqual(["H", "H", "M", "S", null, null, null]);
    expect(serialSearch("FH01178-026")).toEqual({ series: "H", numbers: [1178, 178] });
    expect(serialSearch("FS0150-026")).toEqual({ series: "S", numbers: [150, 50] });
    expect(serialSearch("fs 7")).toEqual({ series: "S", numbers: [7] });
    for (const text of ["HP-2026-0001", "Fahad", "FX01178-026", "178"]) expect(serialSearch(text)).toBeNull();
  });
});
