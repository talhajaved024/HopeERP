/** Build plan M4.1 / M4.2 — projects API (CRUD, status rules, codes, funding) and beneficiaries. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Beneficiary, Project, ProjectDetail } from "@hope/shared";
import { Client, clientFor, completedProject, fundProject, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

let pm: Client;
let pmUser: TestUser;
let finance: Client;
let viewer: Client;

beforeAll(async () => {
  ({ client: pm, user: pmUser } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  ({ client: viewer } = await clientFor("viewer"));
});

async function createProject(overrides: Record<string, unknown> = {}): Promise<Project> {
  const res = await pm.post("/v1/projects", {
    title: "Hand pump — Tharparkar",
    projectType: "Water pump",
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Project;
}

describe("POST /v1/projects", () => {
  it("creates a project with a server-generated HP-YYYY-NNNN code and audits the actor", async () => {
    const project = await createProject({
      title: "  Solar well  ",
      deploymentArea: "Sindh",
      mapsUrl: "https://maps.google.com/?q=24.7,69.8",
      latitude: "24.7461",
      longitude: 69.8,
      estimatedCost: "250000",
      projectCode: "HP-1999-0001", // ignored: unknown keys are stripped
    });
    expect(project.projectCode).toMatch(new RegExp(`^HP-${new Date().getFullYear()}-\\d{4}$`));
    expect(project).toMatchObject({
      title: "Solar well",
      projectType: "Water pump",
      deploymentArea: "Sindh",
      latitude: 24.7461,
      longitude: 69.8,
      estimatedCost: "250000.00",
      currency: "PKR",
      status: "planned",
      progressPct: 0,
      completionDate: null,
      allocated: "0.00",
      fundingGap: "250000.00",
      donorCount: 0,
    });

    const audit = await query<{ actor_id: string; action: string }>(
      "SELECT actor_id, action FROM audit_log WHERE table_name = 'projects' AND record_id = $1",
      [project.id],
    );
    expect(audit).toEqual([{ actor_id: pmUser.id, action: "INSERT" }]);
  });

  it("issues increasing codes", async () => {
    const a = await createProject();
    const b = await createProject();
    expect(Number(b.projectCode.slice(-4))).toBeGreaterThan(Number(a.projectCode.slice(-4)));
  });

  it("a new project starts as planned (or cancelled): nothing can be allocated to it yet", async () => {
    for (const status of ["funded", "in_progress", "completed"]) {
      const res = await pm.post("/v1/projects", { title: "Too early", projectType: "Solar", estimatedCost: "1000", status });
      expect(res.status, status).toBe(422);
      expect(problem(res).errors?.[0]?.path).toBe("status");
    }
    expect((await createProject({ status: "cancelled" })).status).toBe("cancelled");
    expect((await createProject()).status).toBe("planned");
  });

  it("422 with field errors for invalid input", async () => {
    const res = await pm.post("/v1/projects", {
      title: "A",
      mapsUrl: "http://insecure.example.org",
      latitude: 91,
      longitude: 10,
      estimatedCost: "-5",
      progressPct: 101,
      status: "done",
    });
    expect(res.status).toBe(422);
    expect(slug(res)).toBe("validation-failed");
    expect(problem(res).errors?.map((e) => e.path).sort()).toEqual([
      "estimatedCost",
      "latitude",
      "mapsUrl",
      "progressPct",
      "status",
      "title",
    ]);
  });

  it("422 when only one coordinate is given or the dates are out of order", async () => {
    const half = await pm.post("/v1/projects", { title: "Half", projectType: "Solar", latitude: 10 });
    expect(half.status).toBe(422);
    expect(problem(half).errors?.[0]?.path).toBe("longitude");

    const dates = await pm.post("/v1/projects", {
      title: "Dates",
      projectType: "Solar",
      startDate: "2026-05-01",
      completionDate: "2026-04-01",
    });
    expect(dates.status).toBe(422);
    expect(problem(dates).errors?.[0]?.path).toBe("completionDate");
  });

  it("401 without a session; 403 for finance and viewer (no projects:write)", async () => {
    const anonymous = new Client();
    expect((await anonymous.get("/v1/projects")).status).toBe(401);
    const body = { title: "Nope", projectType: "Solar" };
    expect((await finance.post("/v1/projects", body)).status).toBe(403);
    expect((await viewer.post("/v1/projects", body)).status).toBe(403);
  });
});

describe("GET /v1/projects", () => {
  it("filters by status, area, type and search, and paginates with signed cursors", async () => {
    const area = `Area-${randomUUID().slice(0, 8)}`;
    const created: Project[] = [];
    for (let i = 0; i < 5; i++) {
      created.push(await createProject({ deploymentArea: area, projectType: "Shelter", title: `Shelter ${i}` }));
    }
    await fundProject(finance, created[0]!.id);
    expect((await pm.patch(`/v1/projects/${created[0]!.id}`, { status: "in_progress" })).status).toBe(200);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string =
        `/v1/projects?area=${area.toLowerCase()}&type=shelter&limit=2` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
      const res = await viewer.get(url);
      expect(res.status).toBe(200);
      seen.push(...res.body.data.map((p: Project) => p.id));
      cursor = res.body.nextCursor as string | null;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(created.map((p) => p.id).reverse());

    const inProgress = await viewer.get(`/v1/projects?area=${area}&status=in_progress`);
    expect(inProgress.body.data.map((p: Project) => p.id)).toEqual([created[0]!.id]);

    const byCode = await viewer.get(`/v1/projects?search=${created[3]!.projectCode}`);
    expect(byCode.body.data.map((p: Project) => p.id)).toEqual([created[3]!.id]);

    const wildcard = await viewer.get(`/v1/projects?area=${area}&search=${encodeURIComponent("%")}`);
    expect(wildcard.body.data).toEqual([]);

    expect((await viewer.get("/v1/projects?status=done")).status).toBe(422);
    expect((await viewer.get("/v1/projects?limit=101")).status).toBe(422);
  });
});

describe("GET/PATCH /v1/projects/:id", () => {
  it("updates fields, clears optional ones with null, and reads back", async () => {
    const project = await createProject({ address: "Old address", latitude: 1, longitude: 2 });
    await fundProject(finance, project.id);
    const res = await pm.patch(`/v1/projects/${project.id}`, {
      title: "Renamed project",
      address: null,
      latitude: null,
      longitude: null,
      progressPct: 40,
      status: "in_progress",
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      title: "Renamed project",
      address: null,
      latitude: null,
      longitude: null,
      progressPct: 40,
      status: "in_progress",
    });

    const detail = await viewer.get(`/v1/projects/${project.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body as ProjectDetail).toMatchObject({ title: "Renamed project", familiesServed: 0 });
  });

  it("moving to completed sets today's date and 100%; an explicit date is kept", async () => {
    const dragged = await createProject({ progressPct: 60, estimatedCost: "1000" });
    await fundProject(finance, dragged.id);
    const res = await pm.patch(`/v1/projects/${dragged.id}`, { status: "completed" });
    expect(res.status).toBe(200);
    expect(res.body.completionDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.progressPct).toBe(100);

    // The form sends an empty date field as null.
    const emptied = await createProject({ estimatedCost: "1000" });
    await fundProject(finance, emptied.id);
    const today = await pm.patch(`/v1/projects/${emptied.id}`, { status: "completed", completionDate: null });
    expect(today.status, JSON.stringify(today.body)).toBe(200);
    expect(today.body.completionDate).toBe(res.body.completionDate);

    const dated = await createProject({ startDate: "2026-01-10", estimatedCost: "1000" });
    await fundProject(finance, dated.id);
    const explicit = await pm.patch(`/v1/projects/${dated.id}`, {
      status: "completed",
      completionDate: "2026-03-15",
      progressPct: 95,
    });
    expect(explicit.body).toMatchObject({ completionDate: "2026-03-15", progressPct: 95 });
  });

  it("422 when a completed project would lose its completion date", async () => {
    const project = await completedProject(pm, finance);
    const res = await pm.patch(`/v1/projects/${project.id}`, { completionDate: null });
    expect(res.status).toBe(422);
    expect(problem(res).errors).toEqual([
      { path: "completionDate", message: "A completed project needs a completion date" },
    ]);
    // Reopening first makes it legal.
    const reopened = await pm.patch(`/v1/projects/${project.id}`, {
      status: "in_progress",
      completionDate: null,
    });
    expect(reopened.status).toBe(200);
    expect(reopened.body.completionDate).toBeNull();
  });

  it("422 when the patch leaves one coordinate or reverses the dates", async () => {
    const project = await createProject({ latitude: 10, longitude: 20, startDate: "2026-06-01" });
    const coord = await pm.patch(`/v1/projects/${project.id}`, { latitude: null });
    expect(coord.status).toBe(422);
    expect(problem(coord).errors?.[0]?.path).toBe("longitude");

    const dates = await pm.patch(`/v1/projects/${project.id}`, { completionDate: "2026-05-01" });
    expect(dates.status).toBe(422);
    expect(problem(dates).errors?.[0]?.path).toBe("completionDate");
  });

  it("422 for an empty patch or malformed id; 404 for an unknown id; 403 without projects:write", async () => {
    const project = await createProject();
    expect((await pm.patch(`/v1/projects/${project.id}`, {})).status).toBe(422);
    expect((await viewer.get("/v1/projects/not-a-uuid")).status).toBe(422);
    const missing = await viewer.get(`/v1/projects/${randomUUID()}`);
    expect(missing.status).toBe(404);
    expect(slug(missing)).toBe("not-found");
    expect((await pm.patch(`/v1/projects/${randomUUID()}`, { title: "Ghost" })).status).toBe(404);
    expect((await viewer.patch(`/v1/projects/${project.id}`, { title: "X2" })).status).toBe(403);
    expect((await finance.patch(`/v1/projects/${project.id}`, { title: "X2" })).status).toBe(403);
  });
});

describe("GET /v1/projects/:id/funding", () => {
  it("returns the view's figures; a project without an estimate has no gap", async () => {
    const withEstimate = await createProject({ estimatedCost: "1000.50" });
    const res = await finance.get(`/v1/projects/${withEstimate.id}/funding`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      projectId: withEstimate.id,
      estimatedCost: "1000.50",
      currency: "PKR",
      allocated: "0.00",
      fundingGap: "1000.50",
      donorCount: 0,
    });

    const noEstimate = await createProject();
    const open = await viewer.get(`/v1/projects/${noEstimate.id}/funding`);
    expect(open.body).toMatchObject({ estimatedCost: null, fundingGap: null });
    expect((await viewer.get(`/v1/projects/${randomUUID()}/funding`)).status).toBe(404);
  });
});

describe("beneficiaries", () => {
  it("creates, lists, updates and deletes; families served follows", async () => {
    const project = await createProject();
    const base = `/v1/projects/${project.id}/beneficiaries`;

    const created = await pm.post(base, {
      headOfFamily: "Rashid Ali",
      familyCount: 3,
      peopleCount: "17",
      contact: "+92 300 0000000",
    });
    expect(created.status).toBe(201);
    const first = created.body as Beneficiary;
    expect(first).toMatchObject({
      projectId: project.id,
      headOfFamily: "Rashid Ali",
      familyCount: 3,
      peopleCount: 17,
      contact: "+92 300 0000000",
      hasContact: true,
      notes: null,
    });
    const second = await pm.post(base, {});
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ familyCount: 1, peopleCount: null, hasContact: false });

    const detail = await viewer.get(`/v1/projects/${project.id}`);
    expect(detail.body.familiesServed).toBe(4);

    const patched = await pm.patch(`${base}/${first.id}`, { familyCount: 5, contact: null });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ familyCount: 5, contact: null, hasContact: false });

    // Removing needs records:remove, which a project manager does not have.
    expect((await pm.delete(`${base}/${second.body.id}`)).status).toBe(403);
    const { client: admin } = await clientFor("admin");
    expect((await admin.delete(`${base}/${second.body.id}`)).status).toBe(204);
    expect((await admin.delete(`${base}/${second.body.id}`)).status).toBe(404);
    const list = await pm.get(base);
    expect(list.body.data.map((b: Beneficiary) => b.id)).toEqual([first.id]);

    const audit = await query<{ action: string }>(
      "SELECT action FROM audit_log WHERE table_name = 'beneficiaries' AND record_id = $1 ORDER BY id",
      [first.id],
    );
    expect(audit.map((a) => a.action)).toEqual(["BENEFICIARY_CREATED", "BENEFICIARY_UPDATED"]);
  });

  it("stores the contact encrypted and hides it from read-only roles", async () => {
    const project = await createProject();
    const base = `/v1/projects/${project.id}/beneficiaries`;
    const contact = `+92 301 ${Math.floor(1000000 + Math.random() * 8999999)}`;
    const created = await pm.post(base, { headOfFamily: "Private Person", contact });
    expect(created.status).toBe(201);

    const [stored] = await query<{ raw: string }>(
      "SELECT encode(contact_enc, 'escape') AS raw FROM beneficiaries WHERE id = $1",
      [created.body.id],
    );
    expect(stored?.raw).toBeTruthy();
    expect(stored?.raw).not.toContain(contact);

    const asViewer = await viewer.get(base);
    expect(asViewer.status).toBe(200);
    expect(asViewer.body.data[0]).toMatchObject({ contact: null, hasContact: true });
    const asFinance = await finance.get(base);
    expect(asFinance.body.data[0]).toMatchObject({ contact: null, hasContact: true });
    const asPm = await pm.get(base);
    expect(asPm.body.data[0]).toMatchObject({ contact, hasContact: true });
  });

  it("422 for invalid input, 404 for unknown project or beneficiary, 403 without projects:write", async () => {
    const project = await createProject();
    const other = await createProject();
    const base = `/v1/projects/${project.id}/beneficiaries`;
    const created = await pm.post(base, { familyCount: 2 });

    const invalid = await pm.post(base, { familyCount: 0, peopleCount: -1 });
    expect(invalid.status).toBe(422);
    expect(problem(invalid).errors?.map((e) => e.path).sort()).toEqual(["familyCount", "peopleCount"]);
    expect((await pm.patch(`${base}/${created.body.id}`, {})).status).toBe(422);

    expect((await pm.post(`/v1/projects/${randomUUID()}/beneficiaries`, {})).status).toBe(404);
    expect((await pm.get(`/v1/projects/${randomUUID()}/beneficiaries`)).status).toBe(404);
    // A beneficiary cannot be reached through another project's URL.
    const wrongProject = `/v1/projects/${other.id}/beneficiaries/${created.body.id}`;
    expect((await pm.patch(wrongProject, { familyCount: 9 })).status).toBe(404);
    const { client: admin } = await clientFor("admin");
    expect((await admin.delete(wrongProject)).status).toBe(404);

    expect((await viewer.post(base, {})).status).toBe(403);
    expect((await finance.patch(`${base}/${created.body.id}`, { familyCount: 3 })).status).toBe(403);
    expect((await viewer.delete(`${base}/${created.body.id}`)).status).toBe(403);
  });
});

describe("checks before a project moves on", () => {
  const move = (id: string, body: Record<string, unknown>) => pm.patch(`/v1/projects/${id}`, body);

  it("in progress needs at least one allocation", async () => {
    const project = await createProject();
    const refused = await move(project.id, { status: "in_progress" });
    expect(refused.status).toBe(422);
    expect(problem(refused).errors).toEqual([
      { path: "status", message: "Allocate at least one donation to this project before work starts" },
    ]);
    await fundProject(finance, project.id, "1");
    expect((await move(project.id, { status: "in_progress" })).status).toBe(200);
  });

  it("funded needs an estimated cost, and allocations that reach it", async () => {
    const noEstimate = await createProject();
    await fundProject(finance, noEstimate.id, "5000");
    const first = await move(noEstimate.id, { status: "funded" });
    expect(first.status).toBe(422);
    expect(problem(first).errors?.[0]?.path).toBe("estimatedCost");
    // The estimate may arrive in the same request.
    expect((await move(noEstimate.id, { status: "funded", estimatedCost: "5000" })).status).toBe(200);

    const short = await createProject({ estimatedCost: "1000" });
    await fundProject(finance, short.id, "999.99");
    const refused = await move(short.id, { status: "funded" });
    expect(refused.status).toBe(422);
    expect(problem(refused).errors?.[0]).toMatchObject({ path: "status" });
    await fundProject(finance, short.id, "0.01");
    expect((await move(short.id, { status: "funded" })).body).toMatchObject({ status: "funded", allocated: "1000.00" });
  });

  it("completed is refused without an estimate or without any allocation, whatever reason is given", async () => {
    const reason = "The work cost less than expected";
    const empty = await createProject({ estimatedCost: "1000" });
    const noMoney = await move(empty.id, { status: "completed", completionReason: reason });
    expect(noMoney.status).toBe(422);
    expect(problem(noMoney).errors).toEqual([
      { path: "status", message: "A project with no donations allocated to it cannot be completed" },
    ]);

    const noEstimate = await createProject();
    await fundProject(finance, noEstimate.id);
    const refused = await move(noEstimate.id, { status: "completed", completionReason: reason });
    expect(refused.status).toBe(422);
    expect(problem(refused).errors?.[0]?.path).toBe("estimatedCost");
    expect((await viewer.get(`/v1/projects/${empty.id}`)).body.status).toBe("planned");
  });

  it("completing below the estimated cost needs a written reason, which is kept and audited", async () => {
    const project = await createProject({ estimatedCost: "1000" });
    await fundProject(finance, project.id, "600");

    const silent = await move(project.id, { status: "completed" });
    expect(silent.status).toBe(422);
    expect(slug(silent)).toBe("completion-reason-required");
    expect(problem(silent).errors?.[0]?.path).toBe("completionReason");
    expect(problem(silent).detail).toContain("600.00");
    expect(problem(silent).detail).toContain("1000.00");
    expect((await move(project.id, { status: "completed", completionReason: "too short" })).status).toBe(422);

    const reason = "The contractor finished the well for 600; nothing more is owed.";
    const done = await move(project.id, { status: "completed", completionReason: reason });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: "completed", completionNote: reason, progressPct: 100, fundingGap: "400.00" });

    const [entry] = await query<{ actor_id: string; new_data: Record<string, string> }>(
      "SELECT actor_id, new_data FROM audit_log WHERE action = 'PROJECT_COMPLETED_UNDERFUNDED' AND record_id = $1",
      [project.id],
    );
    expect(entry?.actor_id).toBe(pmUser.id);
    expect(entry?.new_data).toMatchObject({ estimatedCost: "1000.00", allocated: "600.00", shortfall: "400.00", reason });

    // Reopening drops the note; a fully funded completion needs none and stores none.
    expect((await move(project.id, { status: "in_progress", completionDate: null })).body.completionNote).toBeNull();
    await fundProject(finance, project.id, "400");
    const full = await move(project.id, { status: "completed" });
    expect(full.status).toBe(200);
    expect(full.body.completionNote).toBeNull();
  });

  it("checks only when the status changes: other edits of a project are not held up", async () => {
    const project = await completedProject(pm, finance, { estimatedCost: "1000" });
    // Raising the estimate afterwards leaves a gap, but editing the completed project still works.
    const edited = await move(project.id, { estimatedCost: "5000", title: "Edited after completion" });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ status: "completed", fundingGap: "4000.00" });
    // Planned and cancelled need nothing.
    const plain = await createProject();
    expect((await move(plain.id, { status: "cancelled" })).status).toBe(200);
    expect((await move(plain.id, { status: "planned" })).status).toBe(200);
  });

  it("reports how much of the allocated money has actually been received", async () => {
    const project = await createProject({ estimatedCost: "1000" });
    const donor = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Pledging Donor" });
    const donation = await finance.post(
      "/v1/donations",
      { donorId: donor.body.id, donationDate: "2026-01-05", amount: "1000", payment: { method: "cash", amount: "250", paymentDate: "2026-01-05" } },
      { "Idempotency-Key": randomUUID() },
    );
    await finance.post("/v1/allocations", { donationId: donation.body.id, projectId: project.id, amount: "800" });

    // The donation is a quarter paid, so a quarter of its 800 allocation has been received.
    const detail = (await viewer.get(`/v1/projects/${project.id}`)).body as ProjectDetail;
    expect(detail).toMatchObject({ allocated: "800.00", allocatedReceived: "200.00" });
    await finance.post(`/v1/donations/${donation.body.id}/payments`, { method: "cash", amount: "750", paymentDate: "2026-01-06" }, { "Idempotency-Key": randomUUID() });
    expect(((await viewer.get(`/v1/projects/${project.id}`)).body as ProjectDetail).allocatedReceived).toBe("800.00");
  });
});
