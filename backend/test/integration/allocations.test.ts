/** Build plan M4.4 — allocations API: limits, closed projects, currency, concurrency, RBAC. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Allocation, Donation, Donor, Project } from "@hope/shared";
import { seeAllRecordsInThisFile, Client, clientFor, completedProject, problem, query, slug, type TestUser, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let finance: Client;
let financeUser: TestUser;
let pm: Client;
let viewer: Client;
let donor: Donor;

beforeAll(async () => {
  ({ client: finance, user: financeUser } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: viewer } = await clientFor("viewer"));
  const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Allocation Donor" });
  expect(res.status).toBe(201);
  donor = res.body as Donor;
});

async function createDonation(amount: string, currency = "PKR"): Promise<Donation> {
  const res = await finance.post(
    "/v1/donations",
    { donorId: donor.id, donationDate: "2026-08-03", amount, currency },
    { "Idempotency-Key": randomUUID() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donation;
}

async function createProject(overrides: Record<string, unknown> = {}): Promise<Project> {
  const res = await pm.post("/v1/projects", { title: "Funded project", projectType: "Solar", ...overrides });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Project;
}

const allocate = (donationId: string, projectId: string, amount: string, client = finance) =>
  client.post("/v1/allocations", { donationId, projectId, amount });

describe("POST /v1/allocations", () => {
  it("splits a donation across projects; funding, donation detail and timeline follow", async () => {
    const donation = await createDonation("100000");
    const a = await createProject({ estimatedCost: "150000" });
    const b = await createProject();

    const first = await allocate(donation.id, a.id, "60000");
    expect(first.status).toBe(201);
    expect(first.body as Allocation).toMatchObject({
      donationId: donation.id,
      donorId: donor.id,
      donorName: "Allocation Donor",
      projectId: a.id,
      projectCode: a.projectCode,
      amount: "60000.00",
      currency: "PKR",
    });
    expect((await allocate(donation.id, b.id, "40000")).status).toBe(201);

    const funding = await viewer.get(`/v1/projects/${a.id}/funding`);
    expect(funding.body).toMatchObject({ allocated: "60000.00", fundingGap: "90000.00", donorCount: 1 });
    const detail = await finance.get(`/v1/donations/${donation.id}`);
    expect(detail.body.amountAllocated).toBe("100000.00");

    const timeline = await viewer.get(`/v1/donors/${donor.id}/timeline`);
    const events = timeline.body.events as { type: string; id: string; projectCode?: string }[];
    expect(events.find((e) => e.id === first.body.id)).toMatchObject({
      type: "allocation",
      projectCode: a.projectCode,
    });

    const audit = await query<{ actor_id: string; action: string }>(
      "SELECT actor_id, action FROM audit_log WHERE table_name = 'donation_allocations' AND record_id = $1",
      [first.body.id],
    );
    expect(audit).toEqual([{ actor_id: financeUser.id, action: "INSERT" }]);
  });

  it("422 allocation-exceeds-donation when the total would pass the donation amount", async () => {
    const donation = await createDonation("1000");
    const a = await createProject();
    const b = await createProject();
    expect((await allocate(donation.id, a.id, "700")).status).toBe(201);

    const over = await allocate(donation.id, b.id, "300.01");
    expect(over.status).toBe(422);
    expect(slug(over)).toBe("allocation-exceeds-donation");
    expect(problem(over).errors).toEqual([
      { path: "amount", message: "Allocation exceeds donation amount" },
    ]);
    // Nothing was written, and the exact remainder still fits.
    expect((await allocate(donation.id, b.id, "300")).status).toBe(201);
  });

  it("two parallel allocations that together exceed the donation: exactly one succeeds", async () => {
    const donation = await createDonation("1000");
    const a = await createProject();
    const b = await createProject();

    const results = await Promise.all([
      allocate(donation.id, a.id, "700"),
      allocate(donation.id, b.id, "700"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(slug(results.find((r) => r.status === 422)!)).toBe("allocation-exceeds-donation");

    const [sum] = await query<{ total: string }>(
      "SELECT sum(amount)::text AS total FROM donation_allocations WHERE donation_id = $1",
      [donation.id],
    );
    expect(sum?.total).toBe("700.00");
  });

  it("409 for a second allocation of the same donation to the same project", async () => {
    const donation = await createDonation("1000");
    const project = await createProject();
    expect((await allocate(donation.id, project.id, "100")).status).toBe(201);
    const again = await allocate(donation.id, project.id, "100");
    expect(again.status).toBe(409);
    expect(problem(again).errors).toEqual([
      { path: "projectId", message: "This donation already has an allocation to this project" },
    ]);
  });

  it("422 project-closed for completed and cancelled projects", async () => {
    const donation = await createDonation("1000");
    for (const status of ["completed", "cancelled"] as const) {
      const project = status === "completed" ? await completedProject(pm, finance) : await createProject({ status });
      const res = await allocate(donation.id, project.id, "100");
      expect(res.status, status).toBe(422);
      expect(slug(res)).toBe("project-closed");
    }
  });

  it("422 currency-mismatch when donation and project currencies differ", async () => {
    const donation = await createDonation("500", "USD");
    const pkrProject = await createProject();
    const res = await allocate(donation.id, pkrProject.id, "100");
    expect(res.status).toBe(422);
    expect(slug(res)).toBe("currency-mismatch");

    const usdProject = await createProject({ currency: "usd" });
    const ok = await allocate(donation.id, usdProject.id, "100");
    expect(ok.status).toBe(201);
    expect(ok.body.currency).toBe("USD");

    // Once money is allocated the project's currency is fixed.
    const change = await pm.patch(`/v1/projects/${usdProject.id}`, { currency: "PKR" });
    expect(change.status).toBe(422);
    expect(problem(change).errors?.[0]?.path).toBe("currency");
  });

  it("422 for invalid bodies and unknown references", async () => {
    const donation = await createDonation("1000");
    const project = await createProject();

    const invalid = await finance.post("/v1/allocations", { donationId: "x", projectId: project.id, amount: "0" });
    expect(invalid.status).toBe(422);
    expect(problem(invalid).errors?.map((e) => e.path).sort()).toEqual(["amount", "donationId"]);

    const noDonation = await allocate(randomUUID(), project.id, "10");
    expect(noDonation.status).toBe(422);
    expect(problem(noDonation).errors?.[0]?.path).toBe("donationId");
    const noProject = await allocate(donation.id, randomUUID(), "10");
    expect(noProject.status).toBe(422);
    expect(problem(noProject).errors?.[0]?.path).toBe("projectId");
  });

  it("403 for roles without allocations:write; 401 without a session", async () => {
    const donation = await createDonation("1000");
    const project = await createProject();
    expect((await allocate(donation.id, project.id, "10", pm)).status).toBe(403);
    expect((await allocate(donation.id, project.id, "10", viewer)).status).toBe(403);
    expect((await new Client().get("/v1/allocations")).status).toBe(401);
  });
});

describe("PATCH /v1/allocations/:id", () => {
  it("changes the amount within the donation limit", async () => {
    const donation = await createDonation("1000");
    const a = await createProject();
    const b = await createProject();
    const first = await allocate(donation.id, a.id, "400");
    await allocate(donation.id, b.id, "500");

    const raised = await finance.patch(`/v1/allocations/${first.body.id}`, { amount: "500" });
    expect(raised.status).toBe(200);
    expect(raised.body.amount).toBe("500.00");

    const over = await finance.patch(`/v1/allocations/${first.body.id}`, { amount: "500.01" });
    expect(over.status).toBe(422);
    expect(slug(over)).toBe("allocation-exceeds-donation");

    const lowered = await finance.patch(`/v1/allocations/${first.body.id}`, { amount: "1" });
    expect(lowered.body.amount).toBe("1.00");
  });

  it("on a closed project the amount can go down but not up", async () => {
    const donation = await createDonation("1000");
    const project = await createProject({ estimatedCost: "400" });
    const allocation = await allocate(donation.id, project.id, "400");
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "completed" })).status).toBe(200);

    const up = await finance.patch(`/v1/allocations/${allocation.body.id}`, { amount: "450" });
    expect(up.status).toBe(422);
    expect(slug(up)).toBe("project-closed");
    // Down is refused too once it would leave a completed project below its estimate
    // (logic-rules.test.ts); a cancelled project gives money back freely.
    const down = await finance.patch(`/v1/allocations/${allocation.body.id}`, { amount: "350" });
    expect(slug(down)).toBe("project-needs-funds");
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "cancelled", completionDate: null })).status).toBe(200);
    expect((await finance.patch(`/v1/allocations/${allocation.body.id}`, { amount: "350" })).status).toBe(200);
  });

  it("422 for a zero amount, 404 for an unknown id, 403 without the permission", async () => {
    const donation = await createDonation("1000");
    const project = await createProject();
    const allocation = await allocate(donation.id, project.id, "400");
    const url = `/v1/allocations/${allocation.body.id}`;
    expect((await finance.patch(url, { amount: "0" })).status).toBe(422);
    expect((await finance.patch(url, {})).status).toBe(422);
    expect((await finance.patch(`/v1/allocations/${randomUUID()}`, { amount: "5" })).status).toBe(404);
    expect((await pm.patch(url, { amount: "5" })).status).toBe(403);
  });

  it("allocations are never deleted", async () => {
    const donation = await createDonation("1000");
    const project = await createProject();
    const allocation = await allocate(donation.id, project.id, "400");
    const res = await finance.delete(`/v1/allocations/${allocation.body.id}`);
    expect(res.status).toBe(404);
    expect(slug(res)).toBe("not-found");
    // The database role itself cannot delete them either.
    await expect(
      query("DELETE FROM donation_allocations WHERE id = $1", [allocation.body.id]),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("GET /v1/donations?unallocated=true", () => {
  it("lists only donations with money left to allocate, with the balance", async () => {
    const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Unallocated Donor" });
    const donorId = res.body.id as string;
    const make = async (amount: string) =>
      (
        await finance.post(
          "/v1/donations",
          { donorId, donationDate: "2026-08-03", amount },
          { "Idempotency-Key": randomUUID() },
        )
      ).body as Donation;
    const full = await make("500");
    const partial = await make("800");
    const untouched = await make("300");
    expect(untouched).toMatchObject({ amountAllocated: "0.00", amountUnallocated: "300.00" });

    const project = await createProject();
    expect((await allocate(full.id, project.id, "500")).status).toBe(201);
    expect((await allocate(partial.id, project.id, "300")).status).toBe(201);

    const list = await viewer.get(`/v1/donations?donorId=${donorId}&unallocated=true`);
    expect(list.status).toBe(200);
    const rows = list.body.data as Donation[];
    expect(rows.map((d) => d.id).sort()).toEqual([partial.id, untouched.id].sort());
    expect(rows.find((d) => d.id === partial.id)).toMatchObject({
      amountAllocated: "300.00",
      amountUnallocated: "500.00",
    });

    const all = await viewer.get(`/v1/donations?donorId=${donorId}`);
    expect(all.body.data).toHaveLength(3);
    expect((await viewer.get("/v1/donations?unallocated=maybe")).status).toBe(422);
  });
});

describe("GET /v1/allocations", () => {
  it("lists by donation or project, newest first, with signed cursors", async () => {
    const donation = await createDonation("1000");
    const projects: Project[] = [];
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const project = await createProject();
      projects.push(project);
      ids.push((await allocate(donation.id, project.id, "100")).body.id as string);
    }

    const page1 = await viewer.get(`/v1/allocations?donationId=${donation.id}&limit=2`);
    expect(page1.status).toBe(200);
    const page2 = await viewer.get(
      `/v1/allocations?donationId=${donation.id}&limit=2&cursor=${encodeURIComponent(String(page1.body.nextCursor))}`,
    );
    expect([...page1.body.data, ...page2.body.data].map((a: Allocation) => a.id)).toEqual(ids.reverse());
    expect(page2.body.nextCursor).toBeNull();

    const byProject = await pm.get(`/v1/allocations?projectId=${projects[0]!.id}`);
    expect(byProject.body.data).toHaveLength(1);
    expect((await viewer.get("/v1/allocations?donationId=nope")).status).toBe(422);
  });
});

describe("GET /v1/projects (funding per row)", () => {
  it("totals each listed project's own allocations, counts donors once, and keeps unfunded projects", async () => {
    const other = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Second Funding Donor" });
    expect(other.status).toBe(201);
    const otherDonation = await finance.post(
      "/v1/donations",
      { donorId: (other.body as Donor).id, donationDate: "2026-08-03", amount: "5000", currency: "PKR" },
      { "Idempotency-Key": randomUUID() },
    );
    expect(otherDonation.status).toBe(201);

    const funded = await createProject({ title: "Row funding funded", estimatedCost: "20000" });
    const unfunded = await createProject({ title: "Row funding unfunded", estimatedCost: "7000" });
    // Two donations from the same donor and one from another: 3 allocations, 2 donors.
    const d1 = await createDonation("4000");
    const d2 = await createDonation("3000");
    expect((await allocate(d1.id, funded.id, "4000")).status).toBe(201);
    expect((await allocate(d2.id, funded.id, "2500")).status).toBe(201);
    expect((await allocate((otherDonation.body as Donation).id, funded.id, "1000")).status).toBe(201);

    const list = await viewer.get("/v1/projects?search=Row%20funding&limit=50");
    expect(list.status).toBe(200);
    const rows = list.body.data as Project[];
    expect(rows.find((p) => p.id === funded.id)).toMatchObject({ allocated: "7500.00", fundingGap: "12500.00", donorCount: 2 });
    expect(rows.find((p) => p.id === unfunded.id)).toMatchObject({ allocated: "0.00", fundingGap: "7000.00", donorCount: 0 });
    // The single-project read uses the same figures.
    expect((await viewer.get(`/v1/projects/${funded.id}`)).body).toMatchObject({ allocated: "7500.00", donorCount: 2 });
  });
});
