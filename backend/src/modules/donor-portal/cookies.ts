import type { CookieOptions, Request, RequestHandler, Response } from "express";
import { COOKIE_DONOR_ACCESS, COOKIE_DONOR_CSRF, COOKIE_DONOR_REFRESH } from "@hope/shared";
import { ACCESS_TTL_SECONDS, verifyDonorAccess } from "../../lib/tokens";
import { issueCsrfToken } from "../../middleware/csrf";
import { db } from "../../db/client";
import { GOOGLE_FLOW_SECONDS } from "./google";
import { liveAccount } from "./repository";
import { DONOR_REFRESH_TTL_DAYS, type IssuedDonorSession } from "./service";

/**
 * Donor sessions use their own `__Host-` cookies (Secure, Path=/, no Domain), separate from the
 * staff ones: a donor session and a staff session never stand in for each other.
 */
const base: CookieOptions = { secure: true, sameSite: "lax", path: "/" };
const REFRESH_MAX_AGE_MS = DONOR_REFRESH_TTL_DAYS * 86_400_000;
export const COOKIE_GOOGLE_FLOW = "__Host-hope_goauth";

export function setDonorCookies(res: Response, session: IssuedDonorSession): void {
  res.cookie(COOKIE_DONOR_ACCESS, session.access, { ...base, httpOnly: true, maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(COOKIE_DONOR_REFRESH, session.refresh, { ...base, httpOnly: true, maxAge: REFRESH_MAX_AGE_MS });
  res.cookie(COOKIE_DONOR_CSRF, issueCsrfToken(), { ...base, httpOnly: false, maxAge: REFRESH_MAX_AGE_MS });
}

export function clearDonorCookies(res: Response): void {
  res.clearCookie(COOKIE_DONOR_ACCESS, { ...base, httpOnly: true });
  res.clearCookie(COOKIE_DONOR_REFRESH, { ...base, httpOnly: true });
  res.clearCookie(COOKIE_DONOR_CSRF, { ...base, httpOnly: false });
}

/** Lax, so it is still sent when Google sends the browser back (a top-level navigation). */
export function setGoogleFlowCookie(res: Response, value: string): void {
  res.cookie(COOKIE_GOOGLE_FLOW, value, { ...base, httpOnly: true, maxAge: GOOGLE_FLOW_SECONDS * 1000 });
}

export function clearGoogleFlowCookie(res: Response): void {
  res.clearCookie(COOKIE_GOOGLE_FLOW, { ...base, httpOnly: true });
}

export function cookieOf(req: Request, name: string): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Sets `req.donor` when the donor access cookie is valid and its sign-in is still live (not
 * signed out, account active and proven, a linked donor record not removed). `donorId` is null
 * for an account that is not linked yet. Never rejects: that is `donorRoute()`'s job. Mounted on
 * the donor portal router only.
 */
export const authenticateDonor: RequestHandler = async (req, _res, next) => {
  const claims = await verifyDonorAccess(cookieOf(req, COOKIE_DONOR_ACCESS));
  if (claims) {
    const live = await liveAccount(db, claims.sid, claims.sub);
    if (live) req.donor = { accountId: claims.sub, donorId: live.donorId, sid: claims.sid };
  }
  next();
};

/** The signed-in donor of a `donorRoute()` (linked) route. */
export function linkedDonor(req: Request): Express.AuthDonor & { donorId: string } {
  const donor = req.donor;
  if (!donor?.donorId) throw new Error("linkedDonor() used on a route without donorRoute()");
  return { ...donor, donorId: donor.donorId };
}
