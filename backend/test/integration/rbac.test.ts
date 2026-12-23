/** Build plan M1.3 — RBAC: permission matrix, MFA gate, and "no route without authorize". */
import type { Router } from "express";
import { describe, expect, it } from "vitest";
import {
  COOKIE_ACCESS,
  PERMISSIONS,
  type Permission,
  type UserRole,
} from "@hope/shared";
import { signAccess } from "../../src/lib/tokens";
import { ACCESS, type AccessDeclaration, type MarkedHandler } from "../../src/middleware/authorize";
import { VALIDATED, type ValidatedHandler } from "../../src/middleware/validate";
import { getCatalog, hasPermission } from "../../src/modules/lookups/catalog";
import { buildV1Router } from "../../src/routes";
import { Client, clientFor, makeUser, query, slug, uniquePhone } from "../helpers";

interface RouteInfo {
  method: string;
  path: string;
  access: AccessDeclaration | undefined;
  validated: boolean;
  /** Index of authorize / validate in the handler chain. */
  accessAt: number;
  validateAt: number;
}

interface Layer {
  route?: { path: string; stack: { method: string; handle: MarkedHandler & ValidatedHandler }[] };
  handle: { stack?: Layer[] };
}

/** Walks the Express router tree and returns every registered route with its declarations. */
function collectRoutes(router: Router): RouteInfo[] {
  const routes: RouteInfo[] = [];
  // The business router is mounted twice (directly and under /view-as/:id): list its routes once.
  const seen = new Set<Layer[]>();
  const walk = (layers: Layer[]) => {
    if (seen.has(layers)) return;
    seen.add(layers);
    for (const layer of layers) {
      if (layer.route) {
        const handlers = layer.route.stack;
        const accessAt = handlers.findIndex((h) => h.handle[ACCESS] !== undefined);
        const validateAt = handlers.findIndex((h) => h.handle[VALIDATED] === true);
        routes.push({
          method: handlers[0]?.method ?? "?",
          path: layer.route.path,
          access: handlers[accessAt]?.handle[ACCESS],
          validated: validateAt >= 0,
          accessAt,
          validateAt,
        });
      } else if (layer.handle.stack) {
        walk(layer.handle.stack);
      }
    }
  };
  walk((router as unknown as { stack: Layer[] }).stack);
  return routes;
}

describe("every /v1 route declares access and validation", () => {
  const routes = collectRoutes(buildV1Router());

  it("finds the registered routes", () => {
    expect(routes.length).toBeGreaterThan(20);
  });

  it("has authorize() or publicRoute() first, then validate()", () => {
    const offenders = routes
      .filter((r) => !r.access || !r.validated || r.accessAt !== 0 || r.validateAt !== 1)
      .map((r) => `${r.method.toUpperCase()} ${r.path}`);
    expect(offenders).toEqual([]);
  });

  it("only the documented auth endpoints are public", () => {
    const publicRoutes = routes
      .filter((r) => r.access?.kind === "public")
      .map((r) => `${r.method.toUpperCase()} ${r.path}`)
      .sort();
    expect(publicRoutes).toEqual([
      // Donor portal (mounted at /donor-portal): Google sign-in and the pre-session endpoints.
      "GET /auth/config",
      "GET /auth/google/callback",
      "GET /auth/google/start",
      "POST /auth/check-link",
      "POST /auth/forgot-password",
      "POST /auth/login",
      "POST /auth/logout",
      "POST /auth/refresh",
      "POST /auth/register",
      "POST /auth/resend-verification",
      "POST /auth/reset-password",
      // Portal access given by staff: the Donor ID and one-time setup code are the credential.
      "POST /auth/setup",
      "POST /auth/setup/check",
      "POST /auth/verify-email",
      // Staff sign-in (mounted at /auth).
      "POST /forgot-password",
      // A new staff member's invitation link is the credential.
      "POST /invite/accept",
      "POST /invite/check",
      "POST /login",
      "POST /logout",
      "POST /mfa",
      "POST /mfa/enroll",
      // The public donation form (mounted at /donation-form): a staff member's link is the credential.
      "POST /open",
      "POST /phone",
      "POST /proof-uploads",
      "POST /refresh",
      "POST /reset-password",
      "POST /reset-password/check",
      "POST /submissions",
      // Vendor portal (mounted at /vendor-portal): the Vendor ID with a password or a manager's one-time code.
      "POST /auth/login",
      "POST /auth/logout",
      "POST /auth/refresh",
      "POST /auth/setup",
      "POST /auth/setup/check",
    ].sort());
  });

  it("vendor routes are their own projects, and what they send while it waits for review", () => {
    const vendorRoutes = routes
      .filter((r) => r.access?.kind === "vendor")
      .map((r) => `${r.method.toUpperCase()} ${r.path}`)
      .sort();
    expect(vendorRoutes).toEqual([
      "DELETE /families/:id",
      "DELETE /uploads/:id",
      "GET /me",
      "GET /projects",
      "GET /projects/:id",
      "POST /projects/:id/families",
      "POST /projects/:id/uploads",
      "POST /projects/:id/uploads/presign",
    ]);
  });

  it("donor routes only read: a donor session can change nothing but its own sign-in, phone step and read marks, and send a donation for staff to check", () => {
    const donorRoutes = routes
      .filter((r) => r.access?.kind === "donor")
      .map((r) => `${r.method.toUpperCase()} ${r.path}`)
      .sort();
    expect(donorRoutes).toEqual([
      "GET /announcements",
      "GET /donation-form",
      "GET /donations",
      "GET /donations/:id",
      "GET /me",
      "GET /projects/:id/completion-report",
      "GET /receipts/:id/download",
      "GET /submissions",
      // The only donor writes: "I have read this announcement" (the donor's own mark), and the
      // phone step that finds the donor's record (16 Dec 2026), or withdraws its waiting request.
      "POST /announcements/:id/read",
      "POST /announcements/read-all",
      "POST /donation-form/proof-uploads",
      "POST /me/link-request/cancel",
      "POST /me/phone",
      // A donation the donor made: a submission that waits for staff (22 Dec 2026).
      "POST /submissions",
    ]);
  });

  it("every write route requires at least one permission or is an auth endpoint", () => {
    const sessionOnlyWrites = routes
      .filter(
        (r) =>
          r.method !== "get" && r.access?.kind === "session" && r.access.permissions.length === 0,
      )
      .map((r) => `${r.method.toUpperCase()} ${r.path}`)
      .sort();
    // Each of these changes only the caller's own state (sessions, password, read marks).
    expect(sessionOnlyWrites).toEqual([
      "DELETE /sessions/:id",
      "POST /:id/read",
      "POST /change-password",
      "POST /logout-all",
      "POST /read-all",
    ]);
  });
});

/** The matrix of docs/02-backend.md §6 as seeded by migration 0007 and changed since, last by 0066 (roles are data now). */
describe("permission matrix (docs/02-backend.md §6)", () => {
  const yes: Record<Permission, UserRole[]> = {
    "donors:read": ["super_admin", "admin", "assistant_manager", "finance", "project_manager", "viewer"],
    "donors:write": ["super_admin", "admin", "assistant_manager", "finance", "project_manager"],
    "donations:write": ["super_admin", "admin", "assistant_manager", "finance", "project_manager"],
    "payments:write": ["super_admin", "admin", "assistant_manager", "finance", "project_manager"],
    "payments:reverse": ["super_admin", "admin", "assistant_manager", "finance"],
    "projects:read": ["super_admin", "admin", "assistant_manager", "finance", "project_manager", "viewer"],
    "projects:write": ["super_admin", "admin", "assistant_manager", "project_manager"],
    "allocations:write": ["super_admin", "admin", "assistant_manager", "finance", "project_manager"],
    "allocations:reduce": ["super_admin", "admin", "assistant_manager", "finance"],
    "receipts:issue": ["super_admin", "admin", "assistant_manager", "finance", "project_manager"],
    "receipts:void": ["super_admin", "admin", "assistant_manager", "finance"],
    "reports:generate": ["super_admin", "admin", "assistant_manager", "project_manager"],
    "exports:run": ["super_admin", "admin", "assistant_manager", "finance", "project_manager"],
    "users:manage": ["super_admin", "admin"],
    "settings:manage": ["super_admin", "admin", "assistant_manager"],
    "audit:read": ["super_admin", "admin", "assistant_manager"],
    "security:manage": ["super_admin"],
    "announcements:manage": ["super_admin", "admin", "assistant_manager"],
    "roles:manage": ["super_admin"],
    "records:remove": ["super_admin", "admin", "assistant_manager", "finance"],
    "vendors:manage": ["super_admin", "admin", "assistant_manager"],
    "media:review": ["super_admin", "admin", "assistant_manager"],
    "projects:message": ["super_admin", "admin", "assistant_manager", "project_manager"],
  };

  it("matches the specification exactly", async () => {
    const catalog = await getCatalog();
    expect(catalog.roleList.map((r) => r.code)).toEqual(["super_admin", "admin", "assistant_manager", "finance", "project_manager", "viewer"]);
    for (const permission of PERMISSIONS) {
      for (const role of catalog.roleList.map((r) => r.code)) {
        expect(await hasPermission(role, permission), `${role} / ${permission}`).toBe(yes[permission].includes(role));
      }
    }
  });

  it("requires two-step verification for every role (migration 0029)", async () => {
    const catalog = await getCatalog();
    expect(catalog.roleList.filter((r) => !r.mfaRequired).map((r) => r.code)).toEqual([]);
    expect(catalog.roleList.map((r) => r.code)).toEqual(["super_admin", "admin", "assistant_manager", "finance", "project_manager", "viewer"]);
    expect(catalog.roleList.filter((r) => r.isSuper).map((r) => r.code)).toEqual(["super_admin"]);
  });
});

describe("enforcement", () => {
  const donor = { fullName: "Forbidden Donor", phone: "+92 300 1234567" };

  it("401 without a session", async () => {
    const client = new Client();
    // A CSRF cookie alone is not a session.
    const res = await client.get("/v1/donors");
    expect(res.status).toBe(401);
    expect(slug(res)).toBe("unauthorized");
  });

  it("403 when the role lacks the permission (a viewer cannot write donors)", async () => {
    for (const role of ["viewer"] as const) {
      const { client } = await clientFor(role);
      expect((await client.get("/v1/donors")).status).toBe(200);
      const res = await client.post("/v1/donors", donor);
      expect(res.status, role).toBe(403);
      expect(slug(res)).toBe("forbidden");
    }
  });

  it("403 mfa-required for an admin/finance session that did not pass TOTP", async () => {
    for (const role of ["admin", "finance"] as const) {
      const user = await makeUser(role);
      // Such a token is never issued by the API; forge one to prove authorize() fails closed.
      // It gets a live session behind it, so only the missing MFA can be the reason for refusal.
      const sid = crypto.randomUUID();
      await query(
        `INSERT INTO app.refresh_sessions (user_id, family_id, token_hash, expires_at)
         VALUES ($1, $2, decode(md5($3), 'hex'), now() + interval '1 day')`,
        [user.id, sid, sid],
      );
      const client = new Client();
      client.cookies.set(COOKIE_ACCESS, await signAccess({ sub: user.id, role, sid, mfa: false }));
      const res = await client.get("/v1/donors");
      expect(res.status, role).toBe(403);
      expect(slug(res)).toBe("mfa-required");
    }
  });

  it("finance with MFA can write donors", async () => {
    const { client } = await clientFor("finance");
    const res = await client.post("/v1/donors", { phone: uniquePhone(), fullName: "Allowed Donor" });
    expect(res.status).toBe(201);
  });
});
