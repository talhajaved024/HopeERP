// Assistant Manager (owner's decision, 23 Dec 2026; migration 0066): Manager Operations appoints a staff
// member, who works with Manager Operations' powers, except staff accounts, until it is removed.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { AdminUser, Donation, Donor } from "@hope/shared";
import { Client, clientFor, makeUser, query, signIn, slug, uniquePhone, type TestUser } from "../helpers";

let manager: Client;
let managerUser: TestUser;
let superAdmin: Client;
let finance: Client;

beforeAll(async () => {
  ({ client: manager, user: managerUser } = await clientFor("admin"));
  ({ client: superAdmin } = await clientFor("super_admin"));
  ({ client: finance } = await clientFor("finance"));
});

const appoint = (by: Client, id: string, assistantManager = true) => by.patch(`/v1/admin/users/${id}`, { assistantManager });

async function donationBy(client: Client): Promise<{ donor: Donor; donation: Donation }> {
  const donor = (await client.post("/v1/donors", { fullName: "Assistant's Donor", phone: uniquePhone() })).body as Donor;
  const res = await client.post("/v1/donations", { donorId: donor.id, donationDate: "2026-12-05", amount: "900" }, { "Idempotency-Key": randomUUID() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { donor, donation: res.body as Donation };
}

describe("appointing", () => {
  it("gives the powers, keeps the person's own role, and is in the audit log", async () => {
    const { client: before, user } = await clientFor("project_manager");
    expect((await manager.get(`/v1/admin/users/${user.id}`)).body).toMatchObject({ assistantSince: null, canBeAssistant: true });

    const res = await appoint(manager, user.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const appointed = res.body as AdminUser;
    expect(appointed.role).toBe("project_manager");
    expect(appointed.assistantSince).not.toBeNull();
    // Signed out, so that the new powers apply at once and everywhere.
    expect((await before.get("/v1/auth/me")).status).toBe(401);

    const me = (await (await signIn(user)).get("/v1/auth/me")).body;
    expect(me.user).toMatchObject({ role: "assistant_manager", roleLabel: "Assistant Manager" });
    expect(me.dataScope).toBe("all");
    expect(me.canImpersonate).toBeUndefined();
    const managerMe = (await manager.get("/v1/auth/me")).body;
    expect(me.permissions).toEqual((managerMe.permissions as string[]).filter((p) => p !== "users:manage"));

    const entries = await query<{ action: string; actor_id: string }>(
      "SELECT action, actor_id FROM audit_log WHERE table_name = 'users' AND record_id = $1 AND action LIKE 'ASSISTANT_%'",
      [user.id],
    );
    expect(entries).toEqual([{ action: "ASSISTANT_APPOINTED", actor_id: managerUser.id }]);
  });

  it("works for any role below Manager Operations, by a super admin too", async () => {
    for (const role of ["finance", "viewer"] as const) {
      const user = await makeUser(role);
      expect((await appoint(superAdmin, user.id)).status, role).toBe(200);
    }
  });

  it("is refused for oneself, for managers, for closed accounts, and as a role of its own", async () => {
    expect((await appoint(manager, managerUser.id)).status).toBe(403);
    const other = await makeUser("admin");
    expect((await appoint(superAdmin, other.id)).status).toBe(422);
    expect((await superAdmin.get(`/v1/admin/users/${other.id}`)).body.canBeAssistant).toBe(false);

    const closed = await makeUser("viewer");
    await manager.patch(`/v1/admin/users/${closed.id}`, { isActive: false });
    expect((await appoint(manager, closed.id)).status).toBe(422);

    const plain = await makeUser("viewer");
    expect((await manager.patch(`/v1/admin/users/${plain.id}`, { role: "assistant_manager" })).status).toBe(422);
    expect((await manager.post("/v1/admin/users", { email: `${randomUUID()}@example.org`, fullName: "Direct Assistant", role: "assistant_manager" })).status).toBe(422);
    expect((await appoint(finance, plain.id)).status).toBe(403);
  });
});

describe("an assistant", () => {
  let user: TestUser;
  let assistant: Client;
  beforeAll(async () => {
    user = await makeUser("project_manager");
    await appoint(manager, user.id);
    assistant = await signIn(user);
  });

  it("sees every donor and donation, vendors and lookups", async () => {
    const { donor, donation } = await donationBy(finance);
    expect((await assistant.get(`/v1/donations/${donation.id}`)).status).toBe(200);
    expect((await assistant.get(`/v1/donors/${donor.id}`)).body.phone).toBe(donor.phone);
    for (const path of ["/v1/vendors", "/v1/admin/lookups/donation_sources", "/v1/admin/project-series", "/v1/admin/audit"]) {
      expect((await assistant.get(path)).status, path).toBe(200);
    }
  });

  it("can't manage staff accounts, appoint anyone or open another person's portal", async () => {
    const someone = await makeUser("viewer");
    const refused = [
      await assistant.get("/v1/admin/users"),
      await appoint(assistant, someone.id),
      await assistant.post("/v1/admin/users", { email: `${randomUUID()}@example.org`, fullName: "Invited", role: "viewer" }),
      await assistant.post(`/v1/admin/users/${someone.id}/impersonate`),
      await assistant.get("/v1/admin/roles"),
    ];
    expect(refused.map((res) => res.status)).toEqual([403, 403, 403, 403, 403]);
    expect(slug(refused[0]!)).toBe("forbidden");
  });

  it("goes back to their own role when it is removed; what they added stays with their colleagues", async () => {
    const mine = await donationBy(assistant);
    const others = await donationBy(finance);
    const { client: colleague } = await clientFor("project_manager");
    expect((await colleague.get(`/v1/donations/${mine.donation.id}`)).status).toBe(200);

    const res = await appoint(manager, user.id, false);
    expect(res.body).toMatchObject({ role: "project_manager", assistantSince: null, canBeAssistant: true });
    expect((await assistant.get("/v1/auth/me")).status).toBe(401);

    const back = await signIn(user);
    expect((await back.get("/v1/auth/me")).body).toMatchObject({ user: { role: "project_manager" }, dataScope: "role" });
    expect((await back.get(`/v1/donations/${mine.donation.id}`)).status).toBe(200);
    expect((await back.get(`/v1/donations/${others.donation.id}`)).status).toBe(404);
    expect((await back.get("/v1/vendors")).status).toBe(403);
  });
});

describe("the appointment ends by itself", () => {
  it("when the account is deactivated, so switching it on again gives no extra powers", async () => {
    const user = await makeUser("finance");
    await appoint(manager, user.id);
    expect((await manager.patch(`/v1/admin/users/${user.id}`, { isActive: false })).body.assistantSince).toBeNull();
    expect((await manager.patch(`/v1/admin/users/${user.id}`, { isActive: true })).body.assistantSince).toBeNull();
  });

  it("when the person becomes Manager Operations, but not on another change of role", async () => {
    const user = await makeUser("viewer");
    await appoint(manager, user.id);
    expect((await manager.patch(`/v1/admin/users/${user.id}`, { role: "finance" })).body.assistantSince).not.toBeNull();
    expect((await manager.patch(`/v1/admin/users/${user.id}`, { role: "admin" })).body).toMatchObject({ role: "admin", assistantSince: null });
  });
});
