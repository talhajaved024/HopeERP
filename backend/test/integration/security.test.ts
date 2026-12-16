import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { IpBlock, SecurityAnomaly, SecurityEvent } from "@hope/shared";
import { flushSecurityEvents, refreshBlocks } from "../../src/modules/security/monitor";
import { asOperator, Client, clientFor, makeUser, slug, type TestUser } from "../helpers";

const PASSWORD_TRIED = "Th1s-Is-Never-Stored!";
let superAdmin: Client;

beforeAll(async () => {
  superAdmin = (await clientFor("super_admin")).client;
});

const login = (client: Client, email: unknown) => client.post("/v1/auth/login", { email, password: PASSWORD_TRIED });

async function anomaliesAbout(subject: string): Promise<SecurityAnomaly[]> {
  await flushSecurityEvents();
  const page = (await superAdmin.get("/v1/security/anomalies?limit=100")).body.data as SecurityAnomaly[];
  return page.filter((a) => a.subject === subject);
}

describe("attack payloads on the sign-in page", () => {
  it("blocks the sender at once, records what was tried, and never stores the password", async () => {
    const attacker = new Client();
    const res = await login(attacker, "' OR 1=1 --");
    expect(res.status).toBe(403);
    expect(slug(res)).toBe("blocked");
    // Everything else from that address is refused too, before any other work is done.
    expect((await attacker.get("/v1/auth/me")).status).toBe(403);
    expect((await login(attacker, "someone@example.org")).status).toBe(403);

    const [anomaly] = await anomaliesAbout(attacker.ip);
    expect(anomaly).toMatchObject({ kind: "injection_probe", severity: "high", subjectType: "ip", blocked: true, status: "open" });
    expect(anomaly?.blockedUntil).not.toBeNull();

    const events = (await superAdmin.get(`/v1/security/anomalies/${anomaly?.id}/events`)).body.data as SecurityEvent[];
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["probe", "blocked_request"]));
    expect(events.find((e) => e.kind === "probe")?.detail).toContain("sql_tautology in email");

    const leaked = await asOperator((db) =>
      db.query("SELECT count(*)::int AS n FROM app.security_events WHERE concat_ws(' ', target, detail, path, user_agent) LIKE $1", [`%${PASSWORD_TRIED}%`]),
    );
    expect(leaked.rows[0].n).toBe(0);
  });

  it("treats an object where the email belongs (NoSQL-style) as an attack", async () => {
    const attacker = new Client();
    expect((await login(attacker, { $ne: null })).status).toBe(403);
  });

  it("lets real users with unusual but valid addresses through", async () => {
    const someone = new Client();
    expect((await login(someone, "o'brien+erp@example.org")).status).toBe(401);
    expect((await someone.get("/v1/auth/me")).status).toBe(401);
  });
});

describe("credential attacks", () => {
  it("blocks password spraying: one address trying many accounts", async () => {
    const sprayer = new Client();
    for (let i = 0; i < 6; i++) expect((await login(sprayer, `spray-${i}-${randomUUID()}@example.org`)).status).toBe(401);
    const [anomaly] = (await anomaliesAbout(sprayer.ip)).filter((a) => a.kind === "password_spraying");
    expect(anomaly).toMatchObject({ severity: "high", blocked: true });
    expect((await sprayer.get("/v1/auth/me")).status).toBe(403);
  });

  it("spots one account attacked from many addresses, without blocking the addresses", async () => {
    const victim: TestUser = await makeUser("viewer");
    const bots = Array.from({ length: 5 }, () => new Client());
    for (const bot of bots) expect((await login(bot, victim.email)).status).toBe(401);
    const [anomaly] = (await anomaliesAbout(victim.email)).filter((a) => a.kind === "distributed_attack");
    expect(anomaly).toMatchObject({ subjectType: "account", severity: "high", blocked: false });
    expect(anomaly?.details).toMatchObject({ addresses: 5 });
    expect((await bots[0]!.get("/v1/auth/me")).status).toBe(401);
  });

  it("records a flood of refused requests as a few counted rows, not one row each", async () => {
    const flooder = new Client();
    const email = `flood-${randomUUID()}@example.org`;
    for (let i = 0; i < 8; i++) await login(flooder, email);
    await flushSecurityEvents();
    // Repeats are merged per one-second batch: at most one row per kind and batch.
    const rows = await asOperator((db) =>
      db.query<{ kind: string; total: number; rows: number }>(
        // Test addresses repeat across test files (shared database): only this test's target.
        "SELECT kind, sum(count)::int AS total, count(*)::int AS rows FROM app.security_events WHERE ip = $1::inet AND target = $2 GROUP BY kind ORDER BY kind",
        [flooder.ip, email],
      ),
    );
    expect(rows.rows.map(({ kind, total }) => ({ kind, total }))).toEqual([
      { kind: "login_failed", total: 5 },
      { kind: "rate_limited", total: 3 },
    ]);
    expect(rows.rows.every((r) => r.rows <= 3)).toBe(true);
  });
});

describe("the Anomalies screen API", () => {
  it("is for super admins only", async () => {
    const { client: admin } = await clientFor("admin");
    for (const res of [
      await admin.get("/v1/security/anomalies"),
      await admin.get("/v1/security/blocks"),
      await admin.post("/v1/security/blocks", { network: "203.0.113.9", reason: "test" }),
    ]) {
      expect(res.status).toBe(403);
    }
    const lookups = (await superAdmin.get("/v1/lookups")).body;
    expect(lookups.statuses.anomaly_kind.map((k: { code: string }) => k.code)).toContain("password_spraying");
  });

  it("blocks and unblocks addresses by hand, and records it in the audit log", async () => {
    const target = new Client();
    const added = await superAdmin.post("/v1/security/blocks", { network: target.ip, minutes: 60, reason: "Seen scanning" });
    expect(added.status).toBe(201);
    expect((await target.get("/v1/auth/me")).status).toBe(403);

    const blocks = (await superAdmin.get("/v1/security/blocks")).body.data as IpBlock[];
    const block = blocks.find((b) => b.id === added.body.id);
    expect(block).toMatchObject({ network: `${target.ip}/32`, automatic: false, reason: "Seen scanning" });

    expect((await superAdmin.post(`/v1/security/blocks/${added.body.id}/lift`)).status).toBe(204);
    expect((await target.get("/v1/auth/me")).status).toBe(401);

    const audit = await asOperator((db) =>
      db.query<{ action: string }>("SELECT action FROM app.audit_log WHERE record_id = $1 ORDER BY id", [added.body.id]),
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["SECURITY_BLOCK_ADDED", "SECURITY_BLOCK_LIFTED"]);

    // Whole networks, too; an address that is not one is refused.
    const net = await superAdmin.post("/v1/security/blocks", { network: "198.51.100.0/24", reason: "Hosting range" });
    expect(net.status).toBe(201);
    expect((await superAdmin.post("/v1/security/blocks", { network: "300.1.1.1", reason: "typo" })).status).toBe(422);
    await superAdmin.post(`/v1/security/blocks/${net.body.id}/lift`);
  });

  it("resolves an anomaly; a new attack opens a new one", async () => {
    const attacker = new Client();
    await login(attacker, "<script>alert(1)</script>");
    const [first] = await anomaliesAbout(attacker.ip);
    expect((await superAdmin.post(`/v1/security/anomalies/${first?.id}/resolve`)).status).toBe(204);
    expect((await superAdmin.post(`/v1/security/anomalies/${first?.id}/resolve`)).status).toBe(404);

    // Lift the automatic block, then attack again.
    const blocks = (await superAdmin.get("/v1/security/blocks")).body.data as IpBlock[];
    const mine = blocks.find((b) => b.network === `${attacker.ip}/32`);
    await superAdmin.post(`/v1/security/blocks/${mine?.id}/lift`);
    await refreshBlocks();
    await login(attacker, "{{7*7}}");
    const all = await anomaliesAbout(attacker.ip);
    expect(all.map((a) => a.status).sort()).toEqual(["open", "resolved"]);
    // A repeat offender is blocked for longer (doubled).
    const again = ((await superAdmin.get("/v1/security/blocks")).body.data as IpBlock[]).find((b) => b.network === `${attacker.ip}/32`);
    const minutes = (Date.parse(again?.expiresAt ?? "") - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(100);
  });
});

describe("an allowlisted office address", () => {
  it("lets many staff sign in from one shared address, while each account stays protected", async () => {
    const office = new Client();
    office.ip = "192.0.2.10";
    // More than the 50-per-15-minutes limit for one address, and many accounts (which would
    // otherwise look like password spraying): never refused, never blocked.
    for (let i = 0; i < 55; i++) {
      expect((await login(office, `staff-${i}-${randomUUID()}@example.org`)).status).toBe(401);
    }
    await flushSecurityEvents();
    expect((await office.get("/v1/auth/me")).status).toBe(401);

    // One account from that address: still 5 tries, then refused.
    const email = `one-account-${randomUUID()}@example.org`;
    for (let i = 0; i < 5; i++) expect((await login(office, email)).status).toBe(401);
    expect((await login(office, email)).status).toBe(429);
  });
});
