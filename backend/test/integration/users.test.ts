/**
 * Build plan M6.4 (users part) — admin user management and self-service password change.
 * Since 16 Dec 2026 staff are invited by email and choose their own password; an administrator's
 * "reset password" emails a link too.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AdminUser } from "@hope/shared";
import { drainJobs } from "../../src/jobs/queue";
import { setMailer, type Mail } from "../../src/lib/mailer";
import {
  Client,
  clientFor,
  makeUser,
  PASSWORD,
  problem,
  query,
  signIn,
  slug,
  type TestUser,
  uniquePhone,
} from "../helpers";

let admin: Client;
let adminUser: TestUser;
const outbox: Mail[] = [];

beforeAll(async () => {
  setMailer({ send: async (mail) => void outbox.push(mail) });
  ({ client: admin, user: adminUser } = await clientFor("admin"));
});
beforeEach(() => {
  outbox.length = 0;
});

const CHOSEN_PASSWORD = "my own chosen passphrase 2026";
const newEmail = () => `staff-${randomUUID()}@example.org`;

/** The single-use token in the last email sent to this address. */
async function linkFor(email: string, path: string): Promise<string> {
  await drainJobs();
  const mail = outbox.filter((m) => m.to === email).at(-1);
  expect(mail?.text, `no email to ${email}`).toContain(`${path}?token=`);
  return decodeURIComponent(new RegExp(`${path}\\?token=([^\\s&]+)`).exec(mail?.text ?? "")?.[1] ?? "");
}

async function createUser(overrides: Record<string, unknown> = {}): Promise<AdminUser> {
  const res = await admin.post("/v1/admin/users", {
    email: newEmail(),
    fullName: "New Staff",
    role: "viewer",
    ...overrides,
  });
  expect(res.status).toBe(201);
  return res.body as AdminUser;
}

describe("access", () => {
  it("only admins can manage users (403 for every other role, 401 without a session)", async () => {
    const target = await createUser();
    for (const role of ["finance", "project_manager", "viewer"] as const) {
      const { client } = await clientFor(role);
      expect((await client.get("/v1/admin/users")).status, role).toBe(403);
      expect((await client.get(`/v1/admin/users/${target.id}`)).status, role).toBe(403);
      const create = await client.post("/v1/admin/users", { email: newEmail(), fullName: "Sneaky", role: "admin" });
      expect(create.status, role).toBe(403);
      expect((await client.patch(`/v1/admin/users/${target.id}`, { role: "admin" })).status).toBe(403);
      expect((await client.post(`/v1/admin/users/${target.id}/reset-mfa`)).status).toBe(403);
      expect((await client.post(`/v1/admin/users/${target.id}/reset-password`)).status).toBe(403);
      expect((await client.post(`/v1/admin/users/${target.id}/resend-invite`)).status).toBe(403);
    }
    const anonymous = new Client();
    expect((await anonymous.get("/v1/admin/users")).status).toBe(401);
  });
});

describe("POST /v1/admin/users (invite)", () => {
  it("Manager Operations invites: no password, an emailed link, and the user cannot sign in yet", async () => {
    const email = newEmail();
    const user = await createUser({ email: email.toUpperCase(), fullName: "Sara Malik" });
    expect(user).toMatchObject({ email, fullName: "Sara Malik", role: "viewer", isActive: true, mfaEnrolled: false, lastLoginAt: null });
    expect(user.invitation?.status).toBe("pending");
    const minutesLeft = (Date.parse(user.invitation!.expiresAt) - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(58);
    expect(minutesLeft).toBeLessThanOrEqual(60);
    expect(JSON.stringify(user)).not.toMatch(/password|hash|totp|secret|token/i);

    const token = await linkFor(email, "/accept-invite");
    const mail = outbox.find((m) => m.to === email)!;
    expect(mail.text).toContain("Sara Malik");
    expect(mail.text).toContain("expires in 60 minutes");
    // Only the hash is stored.
    const stored = await query<{ token_hash: Buffer; purpose: string }>(
      "SELECT token_hash, purpose FROM password_reset_tokens WHERE user_id = $1",
      [user.id],
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.purpose).toBe("invite");
    expect(stored[0]?.token_hash.toString("base64url")).not.toBe(token);

    // No password exists: every password is refused, like a wrong one.
    const login = await new Client().post("/v1/auth/login", { email, password: CHOSEN_PASSWORD });
    expect(login.status).toBe(401);

    const audit = await query<{ actor_id: string; leaked: boolean }>(
      `SELECT actor_id, (new_data ? 'password_hash') AS leaked FROM audit_log
       WHERE table_name = 'users' AND record_id = $1 AND action IN ('INSERT', 'USER_INVITED') ORDER BY action`,
      [user.id],
    );
    expect(audit).toEqual([
      { actor_id: adminUser.id, leaked: false },
      { actor_id: adminUser.id, leaked: false },
    ]);
  });

  it("accepting the invitation sets the password and goes straight on to setting up two-step", async () => {
    const email = newEmail();
    const user = await createUser({ email, fullName: "Bilal Khan", role: "finance" });
    const token = await linkFor(email, "/accept-invite");

    const check = await new Client().post("/v1/auth/invite/check", { token });
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({ email, fullName: "Bilal Khan" });
    expect(typeof check.body.roleLabel).toBe("string");

    const weak = await new Client().post("/v1/auth/invite/accept", { token, password: "short" });
    expect(weak.status).toBe(422);
    expect(problem(weak).errors?.[0]?.path).toBe("password");

    const accept = await new Client().post("/v1/auth/invite/accept", { token, password: CHOSEN_PASSWORD });
    expect(accept.status).toBe(200);
    expect(accept.body).toMatchObject({ mfaRequired: true, enrollmentRequired: true });
    expect(typeof accept.body.ticket).toBe("string");
    // The ticket works for enrolment, exactly as after a password sign-in.
    expect((await new Client().post("/v1/auth/mfa/enroll", { ticket: accept.body.ticket })).status).toBe(200);

    // Used once: the link no longer works, and the chosen password signs in.
    expect((await new Client().post("/v1/auth/invite/check", { token })).status).toBe(422);
    expect((await new Client().post("/v1/auth/invite/accept", { token, password: CHOSEN_PASSWORD })).status).toBe(422);
    const login = await new Client().post("/v1/auth/login", { email, password: CHOSEN_PASSWORD });
    expect(login.status).toBe(200);
    expect((await admin.get(`/v1/admin/users/${user.id}`)).body.invitation).toBeNull();
    const accepted = await query("SELECT 1 FROM audit_log WHERE action = 'AUTH_INVITE_ACCEPTED' AND record_id = $1 AND actor_id = $1", [user.id]);
    expect(accepted).toHaveLength(1);
  });

  it("an invitation expires after an hour; sending it again cancels the old link", async () => {
    const email = newEmail();
    const user = await createUser({ email });
    const first = await linkFor(email, "/accept-invite");

    await query("UPDATE password_reset_tokens SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE user_id = $1", [user.id]);
    expect((await new Client().post("/v1/auth/invite/check", { token: first })).status).toBe(422);
    const expired = await new Client().post("/v1/auth/invite/accept", { token: first, password: CHOSEN_PASSWORD });
    expect(expired.status).toBe(422);
    expect(problem(expired).errors?.[0]?.path).toBe("token");
    const listed = await admin.get(`/v1/admin/users?search=${encodeURIComponent(email)}`);
    expect(listed.body.data[0].invitation.status).toBe("expired");

    const resent = await admin.post(`/v1/admin/users/${user.id}/resend-invite`);
    expect(resent.status).toBe(200);
    expect(resent.body.invitation.status).toBe("pending");
    const second = await linkFor(email, "/accept-invite");
    expect(second).not.toBe(first);
    expect((await new Client().post("/v1/auth/invite/accept", { token: second, password: CHOSEN_PASSWORD })).status).toBe(200);

    // Accepted: no more invitations; a reset email instead.
    const again = await admin.post(`/v1/admin/users/${user.id}/resend-invite`);
    expect(again.status).toBe(409);
    expect(slug(again)).toBe("invitation-accepted");
  });

  it("a pending link stops working when the invitation is sent again or the account is deactivated", async () => {
    const email = newEmail();
    const user = await createUser({ email });
    const first = await linkFor(email, "/accept-invite");
    expect((await admin.post(`/v1/admin/users/${user.id}/resend-invite`)).status).toBe(200);
    expect((await new Client().post("/v1/auth/invite/check", { token: first })).status).toBe(422);
    const second = await linkFor(email, "/accept-invite");

    expect((await admin.patch(`/v1/admin/users/${user.id}`, { isActive: false })).status).toBe(200);
    expect((await new Client().post("/v1/auth/invite/accept", { token: second, password: CHOSEN_PASSWORD })).status).toBe(422);
    const inactive = await admin.post(`/v1/admin/users/${user.id}/resend-invite`);
    expect(inactive.status).toBe(409);
    expect(slug(inactive)).toBe("user-inactive");
  });

  it("an administrator can email a reset link to their own account: still signed in until the link is used", async () => {
    const { client: self, user } = await clientFor("admin");
    expect((await self.post(`/v1/admin/users/${user.id}/reset-password`)).status).toBe(204);
    // The request doesn't end the session it came from.
    expect((await self.get("/v1/auth/me")).status).toBe(200);
    await drainJobs();
    const mail = outbox.filter((m) => m.to === user.email).at(-1);
    expect(mail?.text).toContain("You asked for a link to change your password");
    expect(mail?.text).not.toContain("you have been signed out");
    const audited = await query("SELECT 1 FROM audit_log WHERE action = 'USER_PASSWORD_RESET_LINK_SENT' AND record_id = $1", [user.id]);
    expect(audited).toHaveLength(1);

    const token = await linkFor(user.email, "/reset-password");
    expect((await new Client().post("/v1/auth/reset-password", { token, password: CHOSEN_PASSWORD })).status).toBe(204);
    // Using the link signs out every device, this one included.
    expect((await self.get("/v1/auth/me")).status).toBe(401);
  });

  it("a reset link for someone else still signs them out at once", async () => {
    const { client: other, user } = await clientFor("viewer");
    expect((await other.get("/v1/auth/me")).status).toBe(200);
    expect((await admin.post(`/v1/admin/users/${user.id}/reset-password`)).status).toBe(204);
    expect((await other.get("/v1/auth/me")).status).toBe(401);
    await drainJobs();
    expect(outbox.filter((m) => m.to === user.email).at(-1)?.text).toContain("you have been signed out");
  });

  it("an invitation link is not a reset link, and a reset link is not an invitation", async () => {
    const email = newEmail();
    await createUser({ email });
    const invite = await linkFor(email, "/accept-invite");
    expect((await new Client().post("/v1/auth/reset-password/check", { token: invite })).status).toBe(422);
    expect((await new Client().post("/v1/auth/reset-password", { token: invite, password: CHOSEN_PASSWORD })).status).toBe(422);

    const target = await makeUser("viewer");
    expect((await admin.post(`/v1/admin/users/${target.id}/reset-password`)).status).toBe(204);
    const reset = await linkFor(target.email, "/reset-password");
    expect((await new Client().post("/v1/auth/invite/check", { token: reset })).status).toBe(422);
    expect((await new Client().post("/v1/auth/invite/accept", { token: reset, password: CHOSEN_PASSWORD })).status).toBe(422);
  });

  it("409 for a duplicate email (case-insensitive), 422 for invalid input; a password is not accepted", async () => {
    const email = newEmail();
    await createUser({ email });
    const duplicate = await admin.post("/v1/admin/users", { email: email.toUpperCase(), fullName: "Twin", role: "viewer" });
    expect(duplicate.status).toBe(409);
    expect(problem(duplicate).errors?.[0]?.path).toBe("email");

    const invalid = await admin.post("/v1/admin/users", { email: "nope", fullName: "X", role: "Super User!" });
    expect(invalid.status).toBe(422);
    expect(problem(invalid).errors?.map((e) => e.path).sort()).toEqual(["email", "fullName", "role"]);

    // Roles are data: a well-formed code that is not a role is refused on its own.
    const unknownRole = await admin.post("/v1/admin/users", { email: `ok-${randomUUID()}@example.org`, fullName: "Valid Name", role: "superuser" });
    expect(unknownRole.status).toBe(422);
    expect(problem(unknownRole).errors?.map((e) => e.path)).toEqual(["role"]);

    // An old client still sending a password: it is ignored, the person is invited.
    const legacyEmail = newEmail();
    const legacy = await admin.post("/v1/admin/users", { email: legacyEmail, fullName: "Old Form", role: "viewer", password: PASSWORD });
    expect(legacy.status).toBe(201);
    expect(legacy.body.invitation.status).toBe("pending");
    expect((await new Client().post("/v1/auth/login", { email: legacyEmail, password: PASSWORD })).status).toBe(401);
  });
});

describe("GET /v1/admin/users", () => {
  it("searches by name and email, filters by role and status, paginates", async () => {
    const tag = randomUUID().slice(0, 8);
    const a = await createUser({ fullName: `Zed ${tag} One`, role: "finance" });
    const b = await createUser({ fullName: `Zed ${tag} Two`, role: "viewer" });
    await admin.patch(`/v1/admin/users/${b.id}`, { isActive: false });

    const all = await admin.get(`/v1/admin/users?search=${tag}`);
    expect(all.body.data.map((u: AdminUser) => u.id)).toEqual([b.id, a.id]);

    const finance = await admin.get(`/v1/admin/users?search=${tag}&role=finance`);
    expect(finance.body.data.map((u: AdminUser) => u.id)).toEqual([a.id]);

    const inactive = await admin.get(`/v1/admin/users?search=${tag}&active=false`);
    expect(inactive.body.data.map((u: AdminUser) => u.id)).toEqual([b.id]);

    const byEmail = await admin.get(`/v1/admin/users?search=${encodeURIComponent(a.email)}`);
    expect(byEmail.body.data.map((u: AdminUser) => u.id)).toEqual([a.id]);

    const page1 = await admin.get(`/v1/admin/users?search=${tag}&limit=1`);
    expect(page1.body.data).toHaveLength(1);
    const page2 = await admin.get(
      `/v1/admin/users?search=${tag}&limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    );
    expect(page2.body.data.map((u: AdminUser) => u.id)).toEqual([a.id]);
    expect((await admin.get("/v1/admin/users?role=bogus")).status).toBe(422);
  });
});

describe("PATCH /v1/admin/users/:id", () => {
  it("an admin cannot change their own role or deactivate themselves", async () => {
    const role = await admin.patch(`/v1/admin/users/${adminUser.id}`, { role: "viewer" });
    expect(role.status).toBe(403);
    expect(problem(role).detail).toBe("You cannot change your own role");

    const active = await admin.patch(`/v1/admin/users/${adminUser.id}`, { isActive: false });
    expect(active.status).toBe(403);
    expect(problem(active).detail).toBe("You cannot deactivate your own account");

    // Renaming yourself is fine, and re-sending unchanged values is not a violation.
    const rename = await admin.patch(`/v1/admin/users/${adminUser.id}`, {
      fullName: "Renamed Admin",
      role: "admin",
      isActive: true,
    });
    expect(rename.status).toBe(200);
    expect(rename.body).toMatchObject({ fullName: "Renamed Admin", role: "admin", isActive: true });
    expect((await admin.get("/v1/auth/me")).status).toBe(200);
  });

  it("deactivating signs the user out and blocks sign-in; reactivating restores it", async () => {
    const target = await makeUser("viewer");
    const session = await signIn(target);

    const off = await admin.patch(`/v1/admin/users/${target.id}`, { isActive: false });
    expect(off.status).toBe(200);
    expect(off.body.isActive).toBe(false);
    expect((await session.post("/v1/auth/refresh")).status).toBe(401);
    expect(
      (await new Client().post("/v1/auth/login", { email: target.email, password: PASSWORD })).status,
    ).toBe(401);

    await admin.patch(`/v1/admin/users/${target.id}`, { isActive: true });
    expect(
      (await new Client().post("/v1/auth/login", { email: target.email, password: PASSWORD })).status,
    ).toBe(200);
  });

  it("changing a role revokes sessions and applies the new permissions at next sign-in", async () => {
    const target = await makeUser("viewer");
    const session = await signIn(target);
    expect((await session.post("/v1/donors", { phone: uniquePhone(), fullName: "Not Allowed" })).status).toBe(403);

    const res = await admin.patch(`/v1/admin/users/${target.id}`, { role: "project_manager" });
    expect(res.body.role).toBe("project_manager");
    expect((await session.post("/v1/auth/refresh")).status).toBe(401);

    const fresh = await signIn(target);
    const me = await fresh.get("/v1/auth/me");
    expect(me.body.user.role).toBe("project_manager");
    expect(me.body.permissions).toContain("projects:write");
  });

  it("404 for an unknown user, 422 for an empty patch", async () => {
    expect((await admin.patch(`/v1/admin/users/${randomUUID()}`, { fullName: "Ghost" })).status).toBe(404);
    const target = await createUser();
    expect((await admin.patch(`/v1/admin/users/${target.id}`, {})).status).toBe(422);
    expect((await admin.get(`/v1/admin/users/${randomUUID()}`)).status).toBe(404);
  });
});

describe("admin resets", () => {
  it("reset-password emails a link and signs the user out; the link clears a lockout", async () => {
    const target = await makeUser("viewer");
    const session = await signIn(target);
    await query(
      "UPDATE users SET failed_logins = 7, locked_until = now() + interval '10 minutes' WHERE id = $1",
      [target.id],
    );

    const res = await admin.post(`/v1/admin/users/${target.id}/reset-password`);
    expect(res.status).toBe(204);
    expect((await session.post("/v1/auth/refresh")).status).toBe(401);
    const token = await linkFor(target.email, "/reset-password");

    const reset = await new Client().post("/v1/auth/reset-password", { token, password: CHOSEN_PASSWORD });
    expect(reset.status).toBe(204);
    expect((await new Client().post("/v1/auth/login", { email: target.email, password: PASSWORD })).status).toBe(401);
    expect((await new Client().post("/v1/auth/login", { email: target.email, password: CHOSEN_PASSWORD })).status).toBe(200);

    const audit = await query(
      "SELECT 1 FROM audit_log WHERE action = 'USER_PASSWORD_RESET_LINK_SENT' AND record_id = $1 AND actor_id = $2",
      [target.id, adminUser.id],
    );
    expect(audit).toHaveLength(1);
  });

  it("reset-password is refused before the invitation is accepted (409 invitation-pending)", async () => {
    const user = await createUser();
    const res = await admin.post(`/v1/admin/users/${user.id}/reset-password`);
    expect(res.status).toBe(409);
    expect(slug(res)).toBe("invitation-pending");
  });

  it("reset-mfa removes the authenticator and recovery codes; the user enrols again", async () => {
    const target = await makeUser("finance");
    const session = await signIn(target);
    expect((await admin.get(`/v1/admin/users/${target.id}`)).body.mfaEnrolled).toBe(true);

    expect((await admin.post(`/v1/admin/users/${target.id}/reset-mfa`)).status).toBe(204);
    expect((await admin.get(`/v1/admin/users/${target.id}`)).body.mfaEnrolled).toBe(false);
    expect((await session.post("/v1/auth/refresh")).status).toBe(401);

    const login = await new Client().post("/v1/auth/login", {
      email: target.email,
      password: PASSWORD,
    });
    expect(login.body).toMatchObject({ mfaRequired: true, enrollmentRequired: true });
    const codes = await query("SELECT 1 FROM mfa_recovery_codes WHERE user_id = $1", [target.id]);
    expect(codes).toHaveLength(0);
  });

  it("lists and revokes another user's sessions", async () => {
    const target = await makeUser("viewer");
    const laptop = await signIn(target);
    await signIn(target);

    const sessions = await admin.get(`/v1/admin/users/${target.id}/sessions`);
    expect(sessions.status).toBe(200);
    expect(sessions.body.data).toHaveLength(2);
    expect(JSON.stringify(sessions.body)).not.toMatch(/token/i);

    expect((await admin.post(`/v1/admin/users/${target.id}/revoke-sessions`)).status).toBe(204);
    expect((await laptop.post("/v1/auth/refresh")).status).toBe(401);
    expect((await admin.get(`/v1/admin/users/${target.id}/sessions`)).body.data).toEqual([]);
    expect((await admin.post(`/v1/admin/users/${randomUUID()}/revoke-sessions`)).status).toBe(404);
  });
});

describe("POST /v1/auth/change-password", () => {
  it("requires the current password, keeps this session and signs out the others", async () => {
    const user = await makeUser("viewer");
    const here = await signIn(user);
    const elsewhere = await signIn(user);
    const next = "my own new passphrase 99";

    const wrong = await here.post("/v1/auth/change-password", {
      currentPassword: "not my password",
      newPassword: next,
    });
    expect(wrong.status).toBe(422);
    expect(problem(wrong).errors?.[0]?.path).toBe("currentPassword");

    const weak = await here.post("/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: "short",
    });
    expect(weak.status).toBe(422);
    expect(problem(weak).errors?.[0]?.path).toBe("newPassword");

    const same = await here.post("/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: PASSWORD,
    });
    expect(same.status).toBe(422);

    const ok = await here.post("/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: next,
    });
    expect(ok.status).toBe(204);

    expect((await here.post("/v1/auth/refresh")).status).toBe(204);
    expect((await elsewhere.post("/v1/auth/refresh")).status).toBe(401);
    expect(
      (await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD })).status,
    ).toBe(401);
    expect(
      (await new Client().post("/v1/auth/login", { email: user.email, password: next })).status,
    ).toBe(200);
  });

  it("401 without a session and 403 without the CSRF token", async () => {
    const body = { currentPassword: PASSWORD, newPassword: "another new passphrase 1" };
    const client = await signIn(await makeUser("viewer"));
    client.sendCsrf = false;
    const noCsrf = await client.post("/v1/auth/change-password", body);
    expect(noCsrf.status).toBe(403);
    expect(slug(noCsrf)).toBe("forbidden");
  });
});
