/** New donation: Project → Project Type → the project itself (migration 0059). */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donation, Project } from "@hope/shared";
import { type Client, clientFor, problem, seeAllRecordsInThisFile, uniquePhone } from "../helpers";

seeAllRecordsInThisFile();

let admin: Client;
let pm: Client;
let finance: Client;
let donorId: string;
const label = (stem: string) => `${stem} ${randomUUID().slice(0, 8)}`;

async function lookup(list: string, text: string, projectCode?: string): Promise<{ code: string; label: string }> {
  const res = await admin.post(`/v1/admin/lookups/${list}`, { label: text, ...(projectCode ? { projectCode } : {}) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}
const give = (body: Record<string, unknown>) =>
  finance.post("/v1/donations", { donorId, donationDate: "2026-08-03", amount: "500", ...body }, { "Idempotency-Key": randomUUID() });
async function project(title: string, projectType?: string): Promise<Project> {
  const res = await pm.post("/v1/projects", { title, projectType });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}
const errorPath = (res: Awaited<ReturnType<typeof give>>) => [res.status, problem(res).errors?.[0]?.path];

let water: { code: string; label: string };
let aid: { code: string; label: string };
let pump: { code: string; label: string };
let well: { code: string; label: string };

beforeAll(async () => {
  ({ client: admin } = await clientFor("admin"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  donorId = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Choice Donor" })).body.id;
  water = await lookup("project_names", label("Water"));
  aid = await lookup("project_names", label("Aid"));
  pump = await lookup("project_types", "Pump", water.code);
  well = await lookup("project_types", "Well", water.code);
});

describe("a donation's project and type", () => {
  it("remembers them without allocating anything", async () => {
    const res = await give({ projectNameCode: water.code, projectTypeCode: pump.code });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const wanted = { projectNameCode: water.code, projectNameLabel: water.label, projectTypeCode: pump.code, projectTypeLabel: "Pump", projects: [], amountAllocated: "0.00" };
    expect(res.body as Donation).toMatchObject(wanted);
    expect((await finance.get(`/v1/donations/${res.body.id}`)).body).toMatchObject(wanted);
    expect((await give({ projectNameCode: aid.code })).body).toMatchObject({ projectNameLabel: aid.label, projectTypeCode: null });
    expect((await give({})).body).toMatchObject({ projectNameCode: null, projectTypeLabel: null });
  });

  it("refuses a missing type, another project's type, and unknown or switched-off entries", async () => {
    const off = await lookup("project_types", "Tank", water.code);
    await admin.patch(`/v1/admin/lookups/project_types/${off.code}`, { isActive: false });
    expect(errorPath(await give({ projectNameCode: water.code }))).toEqual([422, "projectTypeCode"]);
    expect(errorPath(await give({ projectNameCode: aid.code, projectTypeCode: pump.code }))).toEqual([422, "projectTypeCode"]);
    expect(errorPath(await give({ projectNameCode: water.code, projectTypeCode: off.code }))).toEqual([422, "projectTypeCode"]);
    expect(errorPath(await give({ projectNameCode: "no_such_name" }))).toEqual([422, "projectNameCode"]);
    expect(errorPath(await give({ projectTypeCode: pump.code }))).toEqual([422, "projectNameCode"]);
  });

  it("allocates to a chosen project only when it has that name and type", async () => {
    const right = await project(water.label, "Pump");
    const other = await project(water.label, "Well");
    const choice = { projectNameCode: water.code, projectTypeCode: pump.code };
    expect(errorPath(await give({ ...choice, projectId: other.id }))).toEqual([422, "projectId"]);
    const res = await give({ ...choice, projectId: right.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ projects: [water.label], amountAllocated: "500.00" });
    // A project without a type, and the form in use today, which sends only the project.
    const plain = await project(aid.label);
    expect((await give({ projectNameCode: aid.code, projectId: plain.id })).status).toBe(201);
    expect((await give({ projectId: other.id })).body).toMatchObject({ projectNameCode: null, projects: [water.label] });
  });

  it("can be corrected later under the same rules", async () => {
    const { id } = (await give({ projectNameCode: water.code, projectTypeCode: pump.code })).body as Donation;
    const patch = (body: Record<string, unknown>) => finance.patch(`/v1/donations/${id}`, body);
    expect((await patch({ projectTypeCode: well.code })).body).toMatchObject({ projectTypeLabel: "Well", amountAllocated: "0.00" });
    expect(errorPath(await patch({ projectNameCode: aid.code }))).toEqual([422, "projectTypeCode"]);
    expect((await patch({ projectNameCode: aid.code, projectTypeCode: null })).body).toMatchObject({ projectNameCode: aid.code, projectTypeCode: null });
    expect((await patch({ projectNameCode: water.code, projectTypeCode: well.code })).status).toBe(200);
    // Switched off since: other fields can still be saved, with or without the unchanged choice.
    await admin.patch(`/v1/admin/lookups/project_types/${well.code}`, { isActive: false });
    expect((await patch({ purpose: "Changed" })).body).toMatchObject({ purpose: "Changed", projectTypeLabel: "Well" });
    expect((await patch({ projectNameCode: water.code, projectTypeCode: well.code })).status).toBe(200);
    expect((await patch({ projectNameCode: null })).body).toMatchObject({ projectNameCode: null, projectTypeCode: null });
    await admin.patch(`/v1/admin/lookups/project_types/${well.code}`, { isActive: true });
  });

  it("the projects list offers the open projects of one name and type", async () => {
    const open = await project(water.label, "Well");
    const cancelled = await project(water.label, "Well");
    await pm.patch(`/v1/projects/${cancelled.id}`, { status: "cancelled" });
    await project(water.label, "Pump");
    const list = async (extra: string) =>
      ((await pm.get(`/v1/projects?title=${encodeURIComponent(water.label.toUpperCase())}&type=well${extra}`)).body.data as Project[]).map((p) => p.id);
    expect(await list("&open=true")).toContain(open.id);
    expect(await list("&open=true")).not.toContain(cancelled.id);
    expect(await list("")).toContain(cancelled.id);
    expect((await pm.get(`/v1/projects?title=${encodeURIComponent(water.label)}&open=true`)).body.data.every((p: Project) => p.title === water.label)).toBe(true);
  });
});
