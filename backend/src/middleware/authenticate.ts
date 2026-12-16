import type { Request, RequestHandler } from "express";
import { COOKIE_ACCESS } from "@hope/shared";
import { verifyAccess } from "../lib/tokens";
import { liveSessionRole } from "../modules/auth/live-session";

/**
 * Verifies the access JWT from the `__Host-hope_at` cookie once per request. Memoised on the
 * request because the global rate limiter (which runs earlier) keys on the user id.
 * A valid token counts only while its sign-in is live: not signed out or revoked, the account
 * active and still holding the token's role (security audit M1; cached, see live-session.ts).
 */
export function resolveUser(req: Request): Promise<Express.AuthUser | undefined> {
  req.authPromise ??= (async () => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const raw = cookies?.[COOKIE_ACCESS] ?? readCookieHeader(req, COOKIE_ACCESS);
    const claims = await verifyAccess(typeof raw === "string" ? raw : undefined);
    if (!claims) return undefined;
    if ((await liveSessionRole(claims.sid, claims.sub)) !== claims.role) return undefined;
    return { id: claims.sub, role: claims.role, sid: claims.sid, mfa: claims.mfa };
  })();
  return req.authPromise;
}

/** The limiter runs before cookie-parser, so fall back to reading the raw header. */
function readCookieHeader(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * Step 6: sets `req.user` when a valid access token is present. It never rejects — public
 * routes exist — rejection is the job of the per-route `authorize()`.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const user = await resolveUser(req);
  if (user) req.user = user;
  next();
};
