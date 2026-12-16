/** Build plan M1.2 / M1.4 — authentication, sessions, lockout, MFA, CSRF, rate limits. */
import { beforeEach, describe, expect, it } from "vitest";
import { COOKIE_ACCESS, COOKIE_CSRF, COOKIE_REFRESH } from "@hope/shared";
import { setMailer, type Mail } from "../../src/lib/mailer";
import { flushBackground } from "../../src/modules/auth/service";
import { invalidateCatalog } from "../../src/modules/lookups/catalog";
import {
  asOperator,
  Client,
  clientFor,
  makeUser,
  nextIp,
  PASSWORD,
  problem,
  query,
  setCookies,
  signIn,
  slug,
  totp,
  uniquePhone,
} from "../helpers";

const outbox: Mail[] = [];
setMailer({ send: async (mail) => void outbox.push(mail) });

beforeEach(() => {
  outbox.length = 0;
});

describe("login", () => {
  it("signs a viewer in (password, then authenticator code) and sets hardened cookies", async () => {
    const user = await makeUser("viewer");
    const client = new Client();
    // Every role requires two-step verification (migration 0029): the password alone opens no session.
    const login = await client.post("/v1/auth/login", { email: user.email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ mfaRequired: true, enrollmentRequired: false });
    expect(setCookies(login)).toEqual([]);

    const res = await client.post("/v1/auth/mfa", { ticket: login.body.ticket, code: await totp(user.totpSecret ?? "") });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { id: user.id, email: user.email, role: "viewer", mfa: true } });

    const cookies = setCookies(res);
    const access = cookies.find((c) => c.startsWith(`${COOKIE_ACCESS}=`)) ?? "";
    const refresh = cookies.find((c) => c.startsWith(`${COOKIE_REFRESH}=`)) ?? "";
    const csrf = cookies.find((c) => c.startsWith(`${COOKIE_CSRF}=`)) ?? "";
    for (const cookie of [access, refresh]) {
      expect(cookie).toMatch(/; Path=\//);
      expect(cookie).toMatch(/; HttpOnly/);
      expect(cookie).toMatch(/; Secure/);
      expect(cookie).toMatch(/; SameSite=Lax/);
      expect(cookie).not.toMatch(/Domain=/i);
    }
    // The CSRF cookie is readable by the portal's JS by design.
    expect(csrf).toMatch(/; Secure/);
    expect(csrf).not.toMatch(/HttpOnly/);
    // No token material in the JSON body.
    expect(JSON.stringify(res.body)).not.toContain(client.cookies.get(COOKIE_ACCESS));

    const me = await client.get("/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.permissions).toEqual(["donors:read", "projects:read"]);
  });

  it("gives the same response for a wrong password and an unknown email", async () => {
    const user = await makeUser("viewer");
    const wrong = await new Client().post("/v1/auth/login", {
      email: user.email,
      password: "not the password at all",
    });
    const unknown = await new Client().post("/v1/auth/login", {
      email: "nobody-here@example.org",
      password: "not the password at all",
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const strip = (b: Record<string, unknown>) => ({ ...b, requestId: undefined });
    expect(strip(wrong.body)).toEqual(strip(unknown.body));
    expect(problem(wrong).detail).toBe("Invalid email or password");
    expect(setCookies(wrong)).toEqual([]);
  });

  it("rejects malformed input with field errors (422)", async () => {
    const res = await new Client().post("/v1/auth/login", { email: "not-an-email" });
    expect(res.status).toBe(422);
    expect(slug(res)).toBe("validation-failed");
    expect(problem(res).errors?.map((e) => e.path).sort()).toEqual(["email", "password"]);
  });

  it("locks the account after 5 failed logins, even for the correct password", async () => {
    const user = await makeUser("viewer");
    for (let i = 0; i < 5; i++) {
      // Different client addresses: this is the per-account lockout, not the IP rate limit.
      const res = await new Client().post("/v1/auth/login", {
        email: user.email,
        password: "wrong password here",
      });
      expect(res.status).toBe(401);
    }
    const [row] = await query<{ failed_logins: number; locked_until: Date | null }>(
      "SELECT failed_logins, locked_until FROM users WHERE id = $1",
      [user.id],
    );
    expect(row?.failed_logins).toBe(5);
    expect(row?.locked_until?.getTime()).toBeGreaterThan(Date.now());

    const locked = await new Client().post("/v1/auth/login", {
      email: user.email,
      password: PASSWORD,
    });
    expect(locked.status).toBe(401);
    expect(problem(locked).detail).toBe("Invalid email or password");

    // Once the lock expires the correct password works again and the counter resets.
    await query("UPDATE users SET locked_until = now() - interval '1 second' WHERE id = $1", [
      user.id,
    ]);
    // (the full sign-in: password, then the authenticator code).
    await signIn(user);
    const [after] = await query<{ failed_logins: number }>(
      "SELECT failed_logins FROM users WHERE id = $1",
      [user.id],
    );
    expect(after?.failed_logins).toBe(0);
  });

  it("rate limits to 5 attempts per 15 minutes per ip+email (429 + Retry-After)", async () => {
    const client = new Client();
    const body = { email: "rate-limited@example.org", password: "whatever password" };
    for (let i = 0; i < 5; i++) {
      expect((await client.post("/v1/auth/login", body)).status).toBe(401);
    }
    const limited = await client.post("/v1/auth/login", body);
    expect(limited.status).toBe(429);
    expect(slug(limited)).toBe("rate-limited");
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("refuses inactive users", async () => {
    const user = await makeUser("viewer");
    await query("UPDATE users SET is_active = false WHERE id = $1", [user.id]);
    const res = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    expect(res.status).toBe(401);
  });
});

describe("MFA (mandatory for admin and finance)", () => {
  it("finance must enrol a TOTP secret before getting a session", async () => {
    const user = await makeUser("finance", { enrolled: false });
    const client = new Client();

    const login = await client.post("/v1/auth/login", { email: user.email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ mfaRequired: true, enrollmentRequired: true });
    expect(setCookies(login)).toEqual([]);
    expect((await client.get("/v1/auth/me")).status).toBe(401);

    // The login ticket alone cannot complete MFA for a user without a secret.
    const premature = await client.post("/v1/auth/mfa", {
      ticket: login.body.ticket,
      code: "123456",
    });
    expect(premature.status).toBe(401);

    const enroll = await client.post("/v1/auth/mfa/enroll", { ticket: login.body.ticket });
    expect(enroll.status).toBe(200);
    expect(enroll.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    // The same URL as a QR code to scan (owner's request, 16 Dec 2026): an SVG data URI.
    expect(enroll.body.qrCode).toMatch(/^data:image\/svg\+xml;base64,/);
    const qrSvg = Buffer.from(enroll.body.qrCode.split(",")[1], "base64").toString("utf8");
    expect(qrSvg).toMatch(/^<svg[^>]+viewBox="0 0 \d+ \d+"/);
    expect(qrSvg).toContain("<path");
    expect(qrSvg).not.toContain(enroll.body.secret); // encoded as modules, never as text
    // Nothing is persisted until a code is confirmed.
    const [before] = await query<{ enrolled: boolean }>(
      "SELECT totp_secret_enc IS NOT NULL AS enrolled FROM users WHERE id = $1",
      [user.id],
    );
    expect(before?.enrolled).toBe(false);

    const confirm = await client.post("/v1/auth/mfa", {
      ticket: enroll.body.ticket,
      code: await totp(enroll.body.secret),
    });
    expect(confirm.status).toBe(200);
    expect(confirm.body.user).toMatchObject({ role: "finance", mfa: true });
    expect(confirm.body.recoveryCodes).toHaveLength(10);

    const me = await client.get("/v1/auth/me");
    expect(me.body.user.mfa).toBe(true);

    // The secret is stored encrypted, never in clear text.
    const [stored] = await query<{ secret: Buffer }>(
      "SELECT totp_secret_enc AS secret FROM users WHERE id = $1",
      [user.id],
    );
    expect(stored?.secret.toString("latin1")).not.toContain(enroll.body.secret);

    // A second enrolment attempt is refused.
    const again = await new Client().post("/v1/auth/login", {
      email: user.email,
      password: PASSWORD,
    });
    expect(again.body).toMatchObject({ mfaRequired: true, enrollmentRequired: false });
    const reEnroll = await new Client().post("/v1/auth/mfa/enroll", { ticket: again.body.ticket });
    expect(reEnroll.status).toBe(409);

    // Recovery codes work exactly once.
    const code = confirm.body.recoveryCodes[0] as string;
    const viaRecovery = await new Client().post("/v1/auth/mfa", { ticket: again.body.ticket, code });
    expect(viaRecovery.status).toBe(200);
    const third = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const reused = await new Client().post("/v1/auth/mfa", { ticket: third.body.ticket, code });
    expect(reused.status).toBe(401);
  });

  it("an enrolled admin needs a valid code; a wrong code is rejected", async () => {
    const user = await makeUser("admin");
    const client = new Client();
    const login = await client.post("/v1/auth/login", { email: user.email, password: PASSWORD });
    expect(login.body).toMatchObject({ mfaRequired: true, enrollmentRequired: false });

    const current = await totp(user.totpSecret ?? "");
    const wrongCode = current === "000000" ? "000001" : "000000";
    const wrong = await client.post("/v1/auth/mfa", { ticket: login.body.ticket, code: wrongCode });
    expect(wrong.status).toBe(401);
    expect(setCookies(wrong)).toEqual([]);

    const ok = await client.post("/v1/auth/mfa", { ticket: login.body.ticket, code: current });
    expect(ok.status).toBe(200);
    expect(ok.body.recoveryCodes).toBeUndefined();
    expect((await client.get("/v1/auth/me")).body.user).toMatchObject({ role: "admin", mfa: true });
  });

  // Security audit M2: a code and a ticket each open one session only (RFC 6238 §5.2).
  it("a code works once: replaying it for another sign-in is refused, the next code works", async () => {
    const user = await makeUser("admin");
    const secret = user.totpSecret ?? "";
    const first = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const code = await totp(secret);
    expect((await new Client().post("/v1/auth/mfa", { ticket: first.body.ticket, code })).status).toBe(200);

    const second = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const replay = await new Client().post("/v1/auth/mfa", { ticket: second.body.ticket, code });
    expect(replay.status).toBe(401);
    expect(setCookies(replay)).toEqual([]);
    // Nothing was spent by the refusal: the same ticket works with the next code.
    const next = await new Client().post("/v1/auth/mfa", { ticket: second.body.ticket, code: await totp(secret) });
    expect(next.status).toBe(200);
  });

  it("a ticket opens one session only, even with a fresh code", async () => {
    const user = await makeUser("admin");
    const secret = user.totpSecret ?? "";
    const login = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const ok = await new Client().post("/v1/auth/mfa", { ticket: login.body.ticket, code: await totp(secret) });
    expect(ok.status).toBe(200);
    const again = await new Client().post("/v1/auth/mfa", { ticket: login.body.ticket, code: await totp(secret) });
    expect(again.status).toBe(401);
  });

  it("two sign-ins started in parallel (two devices) both complete, each with its own code", async () => {
    const user = await makeUser("admin");
    const secret = user.totpSecret ?? "";
    const a = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const b = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    expect((await new Client().post("/v1/auth/mfa", { ticket: a.body.ticket, code: await totp(secret) })).status).toBe(200);
    expect((await new Client().post("/v1/auth/mfa", { ticket: b.body.ticket, code: await totp(secret) })).status).toBe(200);
  });

  it("the same code sent twice at once opens exactly one session", async () => {
    const user = await makeUser("admin");
    const secret = user.totpSecret ?? "";
    const a = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const b = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const code = await totp(secret);
    const results = await Promise.all([
      new Client().post("/v1/auth/mfa", { ticket: a.body.ticket, code }),
      new Client().post("/v1/auth/mfa", { ticket: b.body.ticket, code }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("rejects a forged or garbage ticket", async () => {
    const res = await new Client().post("/v1/auth/mfa", {
      ticket: "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl",
      code: "123456",
    });
    expect(res.status).toBe(401);
  });
});

describe("refresh rotation", () => {
  it("rotates on every use and revokes the family when an old token is replayed", async () => {
    const user = await makeUser("viewer");
    const client = await signIn(user);
    const first = client.cookies.get(COOKIE_REFRESH) ?? "";

    const rotated = await client.post("/v1/auth/refresh");
    expect(rotated.status).toBe(204);
    const second = client.cookies.get(COOKIE_REFRESH) ?? "";
    expect(second).not.toBe(first);
    expect((await client.get("/v1/auth/me")).status).toBe(200);

    // An attacker (or a stale tab) presents the first, already-rotated token.
    const thief = new Client();
    thief.cookies.set(COOKIE_REFRESH, first);
    thief.cookies.set(COOKIE_CSRF, client.cookies.get(COOKIE_CSRF) ?? "");
    const replay = await thief.post("/v1/auth/refresh");
    expect(replay.status).toBe(401);
    expect(problem(replay).detail).toBe("Session revoked");

    const audit = await query(
      "SELECT 1 FROM audit_log WHERE action = 'AUTH_REFRESH_REUSE' AND actor_id = $1",
      [user.id],
    );
    expect(audit).toHaveLength(1);

    // The whole family is now dead: the legitimate newest token no longer works either.
    const after = await client.post("/v1/auth/refresh");
    expect(after.status).toBe(401);

    const active = await query(
      "SELECT 1 FROM refresh_sessions WHERE user_id = $1 AND revoked_at IS NULL",
      [user.id],
    );
    expect(active).toHaveLength(0);
  });

  it("stores only a hash of the refresh token", async () => {
    const user = await makeUser("viewer");
    const client = await signIn(user);
    const raw = client.cookies.get(COOKIE_REFRESH) ?? "";
    const rows = await query<{ token_hash: Buffer }>(
      "SELECT token_hash FROM refresh_sessions WHERE user_id = $1",
      [user.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).toHaveLength(32);
    expect(rows[0]?.token_hash.toString("base64url")).not.toBe(raw);
  });

  it("requires the CSRF header and a refresh cookie", async () => {
    const client = await signIn(await makeUser("viewer"));
    client.sendCsrf = false;
    expect((await client.post("/v1/auth/refresh")).status).toBe(403);

    expect((await new Client().post("/v1/auth/refresh")).status).toBe(403); // no csrf cookie
  });

  it("expires after 12 hours idle", async () => {
    const user = await makeUser("viewer");
    const client = await signIn(user);
    await query(
      "UPDATE refresh_sessions SET created_at = now() - interval '13 hours' WHERE user_id = $1",
      [user.id],
    );
    const res = await client.post("/v1/auth/refresh");
    expect(res.status).toBe(401);
    expect(problem(res).detail).toBe("Session expired");
  });
});

describe("logout", () => {
  it("revokes the session and clears cookies", async () => {
    const client = await signIn(await makeUser("viewer"));
    const refresh = client.cookies.get(COOKIE_REFRESH) ?? "";
    const csrf = client.cookies.get(COOKIE_CSRF) ?? "";

    const res = await client.post("/v1/auth/logout");
    expect(res.status).toBe(204);
    expect(client.cookies.has(COOKIE_ACCESS)).toBe(false);
    expect(client.cookies.has(COOKIE_REFRESH)).toBe(false);

    const stale = new Client();
    stale.cookies.set(COOKIE_REFRESH, refresh);
    stale.cookies.set(COOKIE_CSRF, csrf);
    expect((await stale.post("/v1/auth/refresh")).status).toBe(401);
  });

  it("logout-all revokes every session of the user", async () => {
    const user = await makeUser("viewer");
    const laptop = await signIn(user);
    const phone = await signIn(user);

    const sessions = await laptop.get("/v1/auth/sessions");
    expect(sessions.body.data).toHaveLength(2);
    expect(sessions.body.data.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    expect((await laptop.post("/v1/auth/logout-all")).status).toBe(204);
    expect((await phone.post("/v1/auth/refresh")).status).toBe(401);
  });

  it("a user can revoke one of their other sessions, but not someone else's", async () => {
    const user = await makeUser("viewer");
    const laptop = await signIn(user);
    const phone = await signIn(user);
    const stranger = await signIn(await makeUser("viewer"));

    const list = await laptop.get("/v1/auth/sessions");
    const other = list.body.data.find((s: { current: boolean }) => !s.current) as { id: string };

    expect((await stranger.delete(`/v1/auth/sessions/${other.id}`)).status).toBe(404);
    expect((await laptop.delete(`/v1/auth/sessions/${other.id}`)).status).toBe(204);
    expect((await phone.post("/v1/auth/refresh")).status).toBe(401);
    expect((await laptop.post("/v1/auth/refresh")).status).toBe(204);
  });
});

// Security audit M1: an access token stops working as soon as its sign-in ends, not 15 minutes later.
describe("access ends when the sign-in ends", () => {
  /** A second client presenting only `client`'s current access token. */
  const tokenOf = (client: Client) => {
    const stale = new Client();
    stale.cookies.set(COOKIE_ACCESS, client.cookies.get(COOKIE_ACCESS) ?? "");
    return stale;
  };

  it("after signing out everywhere, another device's access token is refused at once", async () => {
    const user = await makeUser("viewer");
    const laptop = await signIn(user);
    const phone = await signIn(user);
    const phoneToken = tokenOf(phone);
    expect((await phoneToken.get("/v1/auth/me")).status).toBe(200);

    expect((await laptop.post("/v1/auth/logout-all")).status).toBe(204);
    expect((await phoneToken.get("/v1/auth/me")).status).toBe(401);
  });

  it("after signing out, the same access token is refused", async () => {
    const client = await signIn(await makeUser("viewer"));
    const token = tokenOf(client);
    expect((await client.post("/v1/auth/logout")).status).toBe(204);
    expect((await token.get("/v1/donors")).status).toBe(401);
  });

  it("a deactivated user loses access at once; the others keep theirs", async () => {
    const { client: admin } = await clientFor("admin");
    const user = await makeUser("viewer");
    const viewer = await signIn(user);
    const bystander = await signIn(await makeUser("viewer"));
    expect((await viewer.get("/v1/donors")).status).toBe(200);

    expect((await admin.patch(`/v1/admin/users/${user.id}`, { isActive: false })).status).toBe(200);
    expect((await viewer.get("/v1/donors")).status).toBe(401);
    expect((await bystander.get("/v1/donors")).status).toBe(200);
  });

  it("a role change takes effect at once: the token of the old role is refused", async () => {
    const { client: admin } = await clientFor("admin");
    const user = await makeUser("finance");
    const finance = await signIn(user);
    expect((await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Before Demotion" })).status).toBe(201);

    expect((await admin.patch(`/v1/admin/users/${user.id}`, { role: "viewer" })).status).toBe(200);
    expect((await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "After Demotion" })).status).toBe(401);
  });

  it("a normal session keeps working across a token refresh", async () => {
    const client = await signIn(await makeUser("viewer"));
    expect((await client.post("/v1/auth/refresh")).status).toBe(204);
    expect((await client.get("/v1/donors")).status).toBe(200);
  });
});

describe("password reset", () => {
  it("always answers 202 and only mails registered users", async () => {
    const user = await makeUser("viewer");
    const unknown = await new Client().post("/v1/auth/forgot-password", {
      email: "ghost@example.org",
    });
    const known = await new Client().post("/v1/auth/forgot-password", { email: user.email });
    await flushBackground();

    expect(unknown.status).toBe(202);
    expect(known.status).toBe(202);
    expect(unknown.text).toBe(known.text);
    expect(outbox.map((m) => m.to)).toEqual([user.email]);
  });

  it("resets with a single-use token and revokes existing sessions", async () => {
    const user = await makeUser("viewer");
    const oldSession = await signIn(user);

    await new Client().post("/v1/auth/forgot-password", { email: user.email });
    await flushBackground();
    const token = /token=([^\s&]+)/.exec(outbox[0]?.text ?? "")?.[1] ?? "";
    expect(token.length).toBeGreaterThan(20);

    // Only the hash is stored, and the link works for 5 minutes (PASSWORD_RESET_TTL_MINUTES).
    const stored = await query<{ token_hash: Buffer; seconds_left: number }>(
      "SELECT token_hash, extract(epoch FROM expires_at - now())::int AS seconds_left FROM password_reset_tokens WHERE user_id = $1",
      [user.id],
    );
    expect(stored[0]?.token_hash.toString("base64url")).not.toBe(token);
    expect(stored[0]?.seconds_left).toBeGreaterThan(4 * 60);
    expect(stored[0]?.seconds_left).toBeLessThanOrEqual(5 * 60);
    expect(outbox[0]?.text).toContain("expires in 5 minutes");

    const newPassword = "a brand new passphrase 2026";
    // The page can ask whether the link is still usable, without using it up.
    const check = await new Client().post("/v1/auth/reset-password/check", { token: decodeURIComponent(token) });
    expect(check.status).toBe(200);
    const secondsLeft = (Date.parse(check.body.expiresAt) - Date.now()) / 1000;
    expect(secondsLeft).toBeGreaterThan(4 * 60);
    expect(secondsLeft).toBeLessThanOrEqual(5 * 60);
    const unknown = await new Client().post("/v1/auth/reset-password/check", { token: "x".repeat(43) });
    expect(unknown.status).toBe(422);
    expect(problem(unknown).errors?.[0]?.path).toBe("token");

    const tooShort = await new Client().post("/v1/auth/reset-password", { token, password: "short" });
    expect(tooShort.status).toBe(422);
    expect(problem(tooShort).errors?.[0]?.path).toBe("password");

    const reset = await new Client().post("/v1/auth/reset-password", {
      token: decodeURIComponent(token),
      password: newPassword,
    });
    expect(reset.status).toBe(204);

    expect((await oldSession.post("/v1/auth/refresh")).status).toBe(401);
    const oldLogin = await new Client().post("/v1/auth/login", {
      email: user.email,
      password: PASSWORD,
    });
    expect(oldLogin.status).toBe(401);
    const newLogin = await new Client().post("/v1/auth/login", {
      email: user.email,
      password: newPassword,
    });
    expect(newLogin.status).toBe(200);

    const replay = await new Client().post("/v1/auth/reset-password", {
      token: decodeURIComponent(token),
      password: "yet another passphrase 77",
    });
    expect(replay.status).toBe(422);
    expect(problem(replay).errors?.[0]?.path).toBe("token");
    // A used link reads as unusable on the page too.
    expect((await new Client().post("/v1/auth/reset-password/check", { token: decodeURIComponent(token) })).status).toBe(422);
  });

  it("rejects an expired token", async () => {
    const user = await makeUser("viewer");
    await new Client().post("/v1/auth/forgot-password", { email: user.email });
    await flushBackground();
    const token = decodeURIComponent(/token=([^\s&]+)/.exec(outbox[0]?.text ?? "")?.[1] ?? "");
    await query(
      "UPDATE password_reset_tokens SET expires_at = now() - interval '1 minute' WHERE user_id = $1",
      [user.id],
    );
    expect((await new Client().post("/v1/auth/reset-password/check", { token })).status).toBe(422);
    const res = await new Client().post("/v1/auth/reset-password", {
      token,
      password: "a perfectly fine passphrase",
    });
    expect(res.status).toBe(422);
  });
});

describe("session endpoints without a session", () => {
  it.each([
    ["get", "/v1/auth/me"],
    ["get", "/v1/auth/sessions"],
  ] as const)("%s %s → 401", async (method, path) => {
    const res = await new Client().send(method, path);
    expect(res.status).toBe(401);
    expect(slug(res)).toBe("unauthorized");
  });

  it("ignores a tampered access token", async () => {
    const client = await signIn(await makeUser("viewer"));
    const token = client.cookies.get(COOKIE_ACCESS) ?? "";
    client.cookies.set(COOKIE_ACCESS, `${token.slice(0, -4)}AAAA`);
    expect((await client.get("/v1/auth/me")).status).toBe(401);
  });

  it("uses a fresh IP per client in these tests", () => {
    expect(nextIp()).not.toBe(nextIp());
  });
});

// Two-step verification for every role (migration 0029): a session from before the requirement
// was switched on is refused, cannot be refreshed, and the user is guided to set up an authenticator.
describe("two-step required for every role", () => {
  const setViewerMfa = async (required: boolean) => {
    await asOperator((db) => db.query("UPDATE app.roles SET mfa_required = $1 WHERE code = 'viewer'", [required]));
    invalidateCatalog();
  };

  it("a session without two-step is refused, cannot be refreshed, and the next sign-in sets it up", async () => {
    const user = await makeUser("viewer", { enrolled: false });
    let client: Client;
    try {
      // Before the switch: a viewer could sign in with the password alone.
      await setViewerMfa(false);
      client = await signIn(user);
      expect((await client.get("/v1/donors")).status).toBe(200);
    } finally {
      await setViewerMfa(true);
    }

    const refused = await client.get("/v1/donors");
    expect(refused.status).toBe(403);
    expect(slug(refused)).toBe("mfa-required");

    const refresh = await client.post("/v1/auth/refresh");
    expect(refresh.status).toBe(401);
    expect(problem(refresh).detail).toBe("Two-step verification is now required");
    const [live] = await query<{ n: number }>(
      "SELECT count(*)::int AS n FROM refresh_sessions WHERE user_id = $1 AND revoked_at IS NULL",
      [user.id],
    );
    expect(live?.n).toBe(0);

    const again = await new Client().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    expect(again.body).toMatchObject({ mfaRequired: true, enrollmentRequired: true });
  });
});
