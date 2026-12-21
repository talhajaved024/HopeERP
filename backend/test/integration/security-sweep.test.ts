/**
 * Security test (29 Nov 2026): a sweep of the running API as an attacker would try it. The
 * focused tests live in auth, rbac, security, privacy and donor-portal; this file goes wide:
 * every screen's data without a session, with the wrong role, with forged tokens, with hostile
 * input, and with fields a client must never be able to set.
 */
import { randomUUID } from "node:crypto";
import { SignJWT, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { COOKIE_ACCESS, type Donation, type Donor, type Permission, type Project, type ReceiptIssued, type UserRole } from "@hope/shared";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setMailer } from "../../src/lib/mailer";
import { setStorage } from "../../src/lib/storage";
import { hasPermission } from "../../src/modules/lookups/catalog";
import { seeAllRecordsInThisFile, Client, clientFor, memoryStorage, nextIp, query, slug, type TestUser, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

const ROLES: readonly UserRole[] = ["viewer", "project_manager", "finance", "admin", "super_admin"];
const clients = new Map<UserRole, Client>();
const users = new Map<UserRole, TestUser>();
let donor: Donor;
let donation: Donation;
let project: Project;
let receipt: ReceiptIssued;
const id = randomUUID();

/** Every screen's data: the path, and the permission the specification gives it. */
let READS: { path: string; permission: Permission }[] = [];

beforeAll(async () => {
  setStorage(memoryStorage().storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  setMailer({ send: async () => undefined });
  for (const role of ROLES) {
    const { client, user } = await clientFor(role);
    clients.set(role, client);
    users.set(role, user);
  }
  const finance = clients.get("finance")!;
  donor = (await finance.post("/v1/donors", { fullName: "Sweep Donor", email: `sweep-${id}@example.org`, phone: "+92 300 5550101" })).body as Donor;
  project = (await clients.get("project_manager")!.post("/v1/projects", { title: "Sweep project", projectType: "Solar" })).body as Project;
  donation = (
    await finance.post(
      "/v1/donations",
      { donorId: donor.id, donationDate: "2026-08-03", amount: "1000", payment: { method: "cash", amount: "1000", paymentDate: "2026-08-04" } },
      { "Idempotency-Key": randomUUID() },
    )
  ).body as Donation;
  receipt = (await finance.post("/v1/receipts", { donationId: donation.id })).body as ReceiptIssued;

  READS = [
    { path: "/v1/donors", permission: "donors:read" },
    { path: `/v1/donors/${donor.id}`, permission: "donors:read" },
    { path: "/v1/donations", permission: "donors:read" },
    { path: `/v1/donations/${donation.id}`, permission: "donors:read" },
    { path: "/v1/payments", permission: "donors:read" },
    { path: "/v1/projects", permission: "projects:read" },
    { path: `/v1/projects/${project.id}`, permission: "projects:read" },
    { path: "/v1/receipts", permission: "receipts:issue" },
    { path: `/v1/receipts/${receipt.receiptId}`, permission: "receipts:issue" },
    { path: "/v1/dashboard/summary", permission: "donors:read" },
    { path: "/v1/admin/audit", permission: "audit:read" },
    { path: "/v1/admin/users", permission: "users:manage" },
    { path: "/v1/admin/lookups/payment_methods", permission: "users:manage" },
    { path: "/v1/imports", permission: "users:manage" },
  ];
});

const anonymous = () => new Client();

describe("without a session", () => {
  it("no screen's data is served: every read answers 401 and carries no data", async () => {
    const extra = ["/v1/allocations", "/v1/security/anomalies", "/v1/security/blocks", "/v1/notifications", "/v1/search?q=sweep", "/v1/lookups", "/v1/campaigns", "/v1/auth/me", "/v1/auth/sessions", `/v1/jobs/${id}`, `/v1/receipts/${receipt.receiptId}/download`, `/v1/receipts/${receipt.receiptId}/preview`, "/v1/donor-portal/donations", "/v1/donor-portal/me"];
    for (const path of [...READS.map((r) => r.path), ...extra]) {
      const res = await anonymous().get(path);
      expect(res.status, path).toBe(401);
      expect(JSON.stringify(res.body), path).not.toContain("Sweep");
    }
  });

  it("no write is accepted: 401 before any validation", async () => {
    const writes: [("post" | "patch" | "delete"), string][] = [
      ["post", "/v1/donors"],
      ["patch", `/v1/donors/${donor.id}`],
      ["delete", `/v1/donors/${donor.id}`],
      ["post", "/v1/donations"],
      ["patch", `/v1/donations/${donation.id}`],
      ["post", `/v1/donations/${donation.id}/payments`],
      ["post", `/v1/payments/${id}/reverse`],
      ["patch", `/v1/payments/${id}`],
      ["post", "/v1/allocations"],
      ["post", "/v1/receipts"],
      ["post", `/v1/receipts/${receipt.receiptId}/void`],
      ["post", "/v1/projects"],
      ["patch", `/v1/projects/${project.id}`],
      ["post", "/v1/admin/users"],
      ["patch", `/v1/admin/users/${users.get("viewer")!.id}`],
      ["post", `/v1/admin/users/${users.get("viewer")!.id}/reset-mfa`],
      ["post", "/v1/admin/lookups/project_names"],
      ["post", "/v1/exports/donations"],
      ["post", "/v1/security/blocks"],
    ];
    for (const [method, path] of writes) {
      const res = await anonymous().send(method, path, { anything: true });
      // 401 (no session) or 403 (no anti-forgery cookie): refused before anything is read or written.
      expect([401, 403], `${method} ${path} → ${res.status}`).toContain(res.status);
    }
    expect((await query("SELECT 1 FROM donors WHERE id = $1 AND deleted_at IS NULL", [donor.id])).length).toBe(1);
  });
});

describe("with a session of the wrong role", () => {
  it("each role reads exactly the screens its permissions give it, and nothing answers 5xx", async () => {
    for (const role of ROLES) {
      for (const { path, permission } of READS) {
        const res = await clients.get(role)!.get(path);
        const allowed = await hasPermission(role, permission);
        expect(res.status, `${role} ${path}`).toBe(allowed ? 200 : 403);
      }
    }
  });

  it("security monitoring is for super admins only", async () => {
    for (const role of ROLES) {
      const res = await clients.get(role)!.get("/v1/security/anomalies");
      expect(res.status, role).toBe(role === "super_admin" ? 200 : 403);
    }
  });

  it("a viewer changes nothing anywhere", async () => {
    const viewer = clients.get("viewer")!;
    const attempts = [
      await viewer.post("/v1/donors", { phone: uniquePhone(), fullName: "Nope" }),
      await viewer.patch(`/v1/donors/${donor.id}`, { fullName: "Nope" }),
      await viewer.post("/v1/donations", { donorId: donor.id, donationDate: "2026-08-03", amount: "1" }, { "Idempotency-Key": randomUUID() }),
      await viewer.post(`/v1/donations/${donation.id}/payments`, { method: "cash", amount: "1", paymentDate: "2026-08-04" }),
      await viewer.patch(`/v1/payments/${id}`, { paymentDate: "2026-08-04" }),
      await viewer.post("/v1/receipts", { donationId: donation.id }),
      await viewer.post(`/v1/receipts/${receipt.receiptId}/void`, { reason: "because" }),
      await viewer.post("/v1/projects", { title: "Nope", projectType: "Solar" }),
      await viewer.patch(`/v1/projects/${project.id}`, { title: "Nope" }),
      await viewer.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "1" }),
      await viewer.post("/v1/admin/users", { email: "x@example.org", fullName: "Nope Nope", role: "viewer", password: "four unrelated words here 7" }),
      await viewer.post("/v1/admin/lookups/project_names", { label: "Nope" }),
      await viewer.post("/v1/exports/donations", {}),
    ];
    expect(attempts.map((r) => r.status)).toEqual(attempts.map(() => 403));
  });

  it("finance cannot manage users or lookups; a project manager cannot remove records, reverse payments or handle receipts", async () => {
    const finance = clients.get("finance")!;
    const pm = clients.get("project_manager")!;
    expect((await finance.patch(`/v1/admin/users/${users.get("viewer")!.id}`, { role: "admin" })).status).toBe(403);
    expect((await finance.post(`/v1/admin/users/${users.get("admin")!.id}/reset-password`, {})).status).toBe(403);
    expect((await pm.delete(`/v1/donors/${donor.id}`)).status).toBe(403);
    expect((await pm.post(`/v1/payments/${id}/reverse`, { reason: "because" })).status).toBe(403);
    expect((await pm.post(`/v1/receipts/${receipt.receiptId}/void`, { reason: "because" })).status).toBe(403);
    expect((await pm.post("/v1/receipts", { donationId: donation.id })).status).toBe(403);
  });
});

describe("privilege escalation", () => {
  it("an administrator cannot create, promote to, see or change a super admin", async () => {
    const admin = clients.get("admin")!;
    const superId = users.get("super_admin")!.id;
    const create = await admin.post("/v1/admin/users", { email: `esc-${id}@example.org`, fullName: "Escalation Attempt", role: "super_admin", password: "four unrelated words here 7" });
    expect([403, 422]).toContain(create.status);
    expect([403, 422]).toContain((await admin.patch(`/v1/admin/users/${users.get("viewer")!.id}`, { role: "super_admin" })).status);
    expect((await admin.get(`/v1/admin/users/${superId}`)).status).toBe(404);
    expect((await admin.patch(`/v1/admin/users/${superId}`, { isActive: false })).status).toBe(404);
    expect((await admin.post(`/v1/admin/users/${superId}/reset-mfa`, {})).status).toBe(404);
    expect((await admin.post(`/v1/admin/users/${superId}/revoke-sessions`, {})).status).toBe(404);
    const listed = (await admin.get("/v1/admin/users?limit=100")).body.data as { id: string; role: string }[];
    expect(listed.some((u) => u.role === "super_admin")).toBe(false);
    expect((await query<{ role: string }>("SELECT role FROM users WHERE id = $1", [superId]))[0]?.role).toBe("super_admin");
  });

  it("nobody changes their own role or switches themselves off", async () => {
    const admin = clients.get("admin")!;
    const self = users.get("admin")!.id;
    expect((await admin.patch(`/v1/admin/users/${self}`, { role: "super_admin" })).status).toBeGreaterThanOrEqual(400);
    expect((await admin.patch(`/v1/admin/users/${self}`, { isActive: false })).status).toBeGreaterThanOrEqual(400);
    expect((await query<{ role: string; is_active: boolean }>("SELECT role, is_active FROM users WHERE id = $1", [self]))[0]).toMatchObject({ role: "admin", is_active: true });
  });

  it("fields a client must not set are ignored: status, amounts paid, numbers, authorship", async () => {
    const finance = clients.get("finance")!;
    const res = await finance.post(
      "/v1/donations",
      {
        donorId: donor.id,
        donationDate: "2026-08-03",
        amount: "100",
        status: "paid",
        amountPaid: "100",
        amountAllocated: "100",
        recordNo: 999999,
        createdBy: users.get("admin")!.id,
        id: randomUUID(),
        receiptNo: "RCPT-2026-999999",
      },
      { "Idempotency-Key": randomUUID() },
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "pending", amountPaid: "0.00", amountAllocated: "0.00", receiptNo: null, recordedBy: "Test finance" });
    expect(res.body.recordNo).not.toBe(999999);

    const made = await clients.get("project_manager")!.post("/v1/projects", { title: "Mass assignment", projectType: "Solar", allocated: "999999", projectCode: "HP-1999-0001", status: "completed", progressPct: 100 });
    // A new project cannot start completed; without the status it is created, and the rest is ignored.
    expect(made.status).toBe(422);
    const plain = await clients.get("project_manager")!.post("/v1/projects", { title: "Mass assignment", projectType: "Solar", allocated: "999999", projectCode: "HP-1999-0001" });
    expect(plain.body).toMatchObject({ allocated: "0.00", status: "planned" });
    expect(plain.body.projectCode).not.toBe("HP-1999-0001");
  });
});

describe("forged and borrowed tokens", () => {
  const withToken = async (token: string) => {
    const client = anonymous();
    client.cookies.set(COOKIE_ACCESS, token);
    return client.get("/v1/donors");
  };
  const claims = () => ({ role: "super_admin", sid: randomUUID(), mfa: true });

  it("refuses an unsigned token, one signed with another key, and one signed with a shared secret", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ ...claims(), sub: users.get("super_admin")!.id, iss: "hope-api", aud: "hope-portal", exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
    expect((await withToken(`${header}.${body}.`)).status).toBe(401);

    for (const alg of ["EdDSA", "ES256", "RS256"] as const) {
      const { privateKey } = await generateKeyPair(alg);
      const forged = await new SignJWT(claims()).setProtectedHeader({ alg }).setSubject(users.get("super_admin")!.id).setIssuer("hope-api").setAudience("hope-portal").setIssuedAt().setExpirationTime("10m").sign(privateKey);
      expect((await withToken(forged)).status, alg).toBe(401);
    }
    const hs = await new SignJWT(claims()).setProtectedHeader({ alg: "HS256" }).setSubject(users.get("super_admin")!.id).setExpirationTime("10m").sign(new TextEncoder().encode("guessable-secret-guessable-secret"));
    expect((await withToken(hs)).status).toBe(401);
  });

  it("a session token is not accepted in a header or in the address", async () => {
    const token = clients.get("admin")!.cookies.get(COOKIE_ACCESS)!;
    const client = anonymous();
    expect((await client.send("get", "/v1/donors", undefined, { Authorization: `Bearer ${token}` })).status).toBe(401);
    expect((await client.get(`/v1/donors?access_token=${token}&token=${token}`)).status).toBe(401);
  });

  it("changing one character of a real token makes it worthless", async () => {
    const token = clients.get("viewer")!.cookies.get(COOKIE_ACCESS)!;
    const [h, p, s] = token.split(".") as [string, string, string];
    const payload = JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
    const promoted = Buffer.from(JSON.stringify({ ...payload, role: "super_admin" })).toString("base64url");
    expect((await withToken(`${h}.${promoted}.${s}`)).status).toBe(401);
    // A character in the middle: the last byte of an Ed25519 signature is often zero already, so
    // replacing the end with "AA" left the token unchanged (and valid) about once in 16 runs.
    const middle = Math.floor(s.length / 2);
    const altered = `${s.slice(0, middle)}${s[middle] === "A" ? "B" : "A"}${s.slice(middle + 1)}`;
    expect((await withToken(`${h}.${p}.${altered}`)).status).toBe(401);
  });
});

describe("hostile input", () => {
  const PAYLOADS = [
    "' OR '1'='1",
    "'; DROP TABLE app.donors; --",
    "1; SELECT pg_sleep(5)--",
    "\" OR \"\"=\"",
    "%' UNION SELECT password_hash FROM app.users --",
    "${7*7}{{7*7}}",
    "../../../../etc/passwd",
    "<script>alert(1)</script>",
    "\u0000",
    "x".repeat(5000),
  ];

  it("search boxes and filters treat SQL as text: no error, no extra rows, nothing dropped", async () => {
    const finance = clients.get("finance")!;
    const lists = ["/v1/donors?search=", "/v1/donors?city=", "/v1/projects?search=", "/v1/projects?area=", "/v1/search?q=", "/v1/donations?status=", "/v1/donations?cursor=", "/v1/donations?from=", "/v1/donations?recordNo=", "/v1/donations?source=", "/v1/payments?method=", "/v1/receipts?search=", "/v1/admin/audit?action="];
    const started = Date.now();
    for (const base of lists) {
      for (const payload of PAYLOADS) {
        const client = base.startsWith("/v1/admin") ? clients.get("admin")! : finance;
        const res = await client.get(base + encodeURIComponent(payload));
        expect([200, 400, 422], `${base}${payload.slice(0, 30)} → ${res.status}`).toContain(res.status);
        if (res.status === 200 && Array.isArray(res.body.data) && payload.includes("OR") && /\/(donors|projects)\?search=/.test(base)) {
          // "always true" injected into a filter would return every row.
          expect(res.body.data.length, `${base}${payload}`).toBe(0);
        }
      }
    }
    // No payload made the database wait (pg_sleep) or lose a table.
    expect(Date.now() - started).toBeLessThan(20_000);
    expect((await query("SELECT count(*)::int AS n FROM donors"))[0]?.n).toBeGreaterThan(0);
    expect((await query("SELECT count(*)::int AS n FROM users"))[0]?.n).toBeGreaterThan(0);
  });

  it("ids in the address must be ids", async () => {
    const finance = clients.get("finance")!;
    for (const bad of ["1%20OR%201=1", "..%2F..%2Fadmin%2Fusers", "null", "%00", "0", `${donor.id}'--`]) {
      for (const path of [`/v1/donors/${bad}`, `/v1/donations/${bad}`, `/v1/projects/${bad}`, `/v1/receipts/${bad}/download`]) {
        const res = await finance.get(path);
        expect([404, 422], `${path} → ${res.status}`).toContain(res.status);
      }
    }
    // A lookup list is chosen from a fixed set, never used as a table name.
    for (const list of ["users", "donors;drop", "pg_catalog.pg_shadow", "refresh_tokens"]) {
      expect((await clients.get("admin")!.get(`/v1/admin/lookups/${encodeURIComponent(list)}`)).status, list).toBe(422);
    }
  });

  it("stored text comes back as data, and is escaped where the server builds HTML", async () => {
    const finance = clients.get("finance")!;
    const name = `<img src=x onerror="alert(1)"> O'Brien <script>alert(2)</script>`;
    const evil = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: name, city: "</td><script>x</script>" })).body as Donor;
    expect(evil.fullName).toBe(name);
    const gift = (
      await finance.post(
        "/v1/donations",
        { donorId: evil.id, donationDate: "2026-08-03", amount: "10", purpose: "<svg onload=alert(3)>", payment: { method: "cash", amount: "10", paymentDate: "2026-08-04" } },
        { "Idempotency-Key": randomUUID() },
      )
    ).body as Donation;
    const issued = (await finance.post("/v1/receipts", { donationId: gift.id })).body as ReceiptIssued;

    const list = await finance.get(`/v1/donors/${evil.id}`);
    expect(String(list.headers["content-type"])).toContain("application/json");
    expect(list.headers["x-content-type-options"]).toBe("nosniff");

    const preview = await finance.get(`/v1/receipts/${issued.receiptId}/preview`);
    expect(preview.status).toBe(200);
    expect(preview.text).not.toContain("<script>alert(2)");
    expect(preview.text).not.toContain("<img src=x");
    expect(preview.text).not.toContain("<svg onload");
    expect(preview.text).toContain("&lt;script&gt;");
    // And the preview could not run a script even if one got through.
    expect(String(preview.headers["content-security-policy"])).toMatch(/script-src 'none'|default-src 'none'/);
  });

  it("a spreadsheet export cannot carry a formula typed into a name", async () => {
    const finance = clients.get("finance")!;
    await finance.post("/v1/donors", { phone: uniquePhone(), fullName: `=HYPERLINK("http://evil.example","click")`, city: "+SUM(1,1)" });
    const res = await finance.post("/v1/exports/donors", { format: "csv" });
    expect([200, 202], JSON.stringify(res.body).slice(0, 200)).toContain(res.status);
    if (res.status === 200 && typeof res.text === "string") {
      expect(res.text).not.toMatch(/(^|,|")=HYPERLINK/m);
    }
  });

  it("oversized, malformed and prototype-polluting bodies are refused cleanly", async () => {
    const finance = clients.get("finance")!;
    const big = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "A".repeat(200_000) });
    expect([413, 422]).toContain(big.status);

    const polluted = await finance.send("post", "/v1/donors", JSON.parse('{"fullName":"Proto Test","__proto__":{"isAdmin":true},"constructor":{"prototype":{"isAdmin":true}}}'));
    expect([201, 422]).toContain(polluted.status);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();

    let nested: unknown = "x";
    for (let i = 0; i < 2000; i++) nested = { a: nested };
    const deep = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Deep", notes: nested });
    expect(deep.status).toBeLessThan(500);

    const wrongType = await finance.send("post", "/v1/donors", "fullName=Form+Post", { "Content-Type": "application/x-www-form-urlencoded" });
    expect(wrongType.status).toBeGreaterThanOrEqual(400);
    expect(wrongType.status).toBeLessThan(500);
  });
});

describe("requests from another website", () => {
  it("a write from a foreign origin, or without the anti-forgery header, is refused even with valid cookies", async () => {
    const finance = clients.get("finance")!;
    const stolen = new Client();
    for (const [name, value] of finance.cookies) stolen.cookies.set(name, value);

    stolen.origin = "https://evil.example";
    expect((await stolen.post("/v1/donors", { phone: uniquePhone(), fullName: "Forged" })).status).toBe(403);
    stolen.origin = undefined;
    expect((await stolen.post("/v1/donors", { phone: uniquePhone(), fullName: "Forged" })).status).toBe(403);
    stolen.origin = "http://localhost:3200";
    stolen.sendCsrf = false;
    const noHeader = await stolen.post("/v1/donors", { phone: uniquePhone(), fullName: "Forged" });
    expect(noHeader.status).toBe(403);
    expect((await query("SELECT 1 FROM donors WHERE full_name = 'Forged'")).length).toBe(0);
  });

  it("a foreign origin gets no permission to read responses", async () => {
    const client = clients.get("finance")!;
    const saved = client.origin;
    client.origin = "https://evil.example";
    const res = await client.get("/v1/donors");
    client.origin = saved;
    // Without this header a browser hands the response to no other site.
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("one user's things are not another's", () => {
  it("notifications, sessions and background jobs are private to their owner", async () => {
    const finance = clients.get("finance")!;
    const viewer = clients.get("viewer")!;
    const sessions = (await finance.get("/v1/auth/sessions")).body as unknown;
    const mine = ((Array.isArray(sessions) ? sessions : Object.values(sessions as object).find(Array.isArray)) ?? []) as { id: string }[];
    expect(mine.length).toBeGreaterThan(0);
    expect((await viewer.delete(`/v1/auth/sessions/${mine[0]!.id}`)).status).toBe(404);
    expect((await viewer.get(`/v1/jobs/${receipt.jobId}`)).status).toBe(404);
    // Notifications are addressed by role; one that is not addressed to the reader does not exist for them
    // (notifications.test.ts covers the role cases).
    expect((await viewer.post("/v1/notifications/999999999/read")).status).toBe(404);
    // The finance session is untouched.
    expect((await finance.get("/v1/auth/me")).status).toBe(200);
  });

  it("donor contact details go only to roles that may read donors, and are unreadable in the database", async () => {
    // Only roles with donors:read get a donor at all; and at rest the contact is not readable.
    for (const role of ROLES) {
      const res = await clients.get(role)!.get(`/v1/donors/${donor.id}`);
      expect(res.status, role).toBe((await hasPermission(role, "donors:read")) ? 200 : 403);
    }
    const [row] = await query<Record<string, unknown>>("SELECT * FROM donors WHERE id = $1", [donor.id]);
    const stored = JSON.stringify(row, (_k, v: unknown) => (Buffer.isBuffer(v) ? v.toString("latin1") : v));
    expect(stored).not.toContain("5550101");
    expect(stored).not.toContain(`sweep-${id}@example.org`);
  });
});

describe("what the server tells strangers", () => {
  it("errors never show a stack trace, a query, or the software in use", async () => {
    const res = await anonymous().get("/v1/this/does/not/exist");
    expect(res.status).toBe(404);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers.server).toBeUndefined();
    const text = JSON.stringify(res.body);
    for (const leak of ["node_modules", "at ", "SELECT", "postgres", "express", "drizzle"]) expect(text, leak).not.toContain(leak);

    const bad = await clients.get("finance")!.get("/v1/donations?cursor=%27");
    expect(JSON.stringify(bad.body)).not.toMatch(/syntax error|pg_|relation|stack/i);
  });

  it("sign-in gives one answer for a wrong password and an unknown account, staff and donor", async () => {
    const real = await new Client().post("/v1/auth/login", { email: users.get("viewer")!.email, password: "wrong wrong wrong wrong 1" });
    const none = await new Client().post("/v1/auth/login", { email: `nobody-${id}@example.org`, password: "wrong wrong wrong wrong 1" });
    expect(real.status).toBe(401);
    expect(none.status).toBe(401);
    expect(real.body.detail).toBe(none.body.detail);
    const forgot = await new Client().post("/v1/auth/forgot-password", { email: `nobody-${id}@example.org` });
    expect(forgot.status).toBe(202);
    const donorForgot = await new Client().post("/v1/donor-portal/auth/forgot-password", { email: `nobody-${id}@example.org` });
    expect(donorForgot.status).toBe(202);
  });

  it("guessing passwords is cut off", async () => {
    const client = new Client();
    client.ip = nextIp();
    const email = users.get("project_manager")!.email;
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await client.post("/v1/auth/login", { email, password: `guess number ${i} of many` })).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses.slice(5).every((s) => s === 429 || s === 423 || s === 403 || s === 401)).toBe(true);
    expect(statuses.slice(5)).toContain(429);
    expect(slug(await client.post("/v1/auth/login", { email, password: "one more guess here" }))).not.toBe("");
  });
});
