import type { CookieOptions, Response } from "express";
import { COOKIE_ACCESS, COOKIE_CSRF, COOKIE_REFRESH } from "@hope/shared";
import { ACCESS_TTL_SECONDS } from "../../lib/tokens";
import { issueCsrfToken } from "../../middleware/csrf";
import { REFRESH_TTL_DAYS, type IssuedSession } from "./service";

/**
 * `__Host-` cookies: Secure, Path=/, no Domain. Access and refresh are httpOnly; the CSRF cookie
 * is deliberately readable by the portal's JS (it is a CSRF token, not a credential).
 */
const base: CookieOptions = { secure: true, sameSite: "lax", path: "/" };
const REFRESH_MAX_AGE_MS = REFRESH_TTL_DAYS * 86_400_000;

export function setSessionCookies(res: Response, session: IssuedSession): void {
  res.cookie(COOKIE_ACCESS, session.access, {
    ...base,
    httpOnly: true,
    maxAge: ACCESS_TTL_SECONDS * 1000,
  });
  res.cookie(COOKIE_REFRESH, session.refresh, {
    ...base,
    httpOnly: true,
    maxAge: REFRESH_MAX_AGE_MS,
  });
  res.cookie(COOKIE_CSRF, issueCsrfToken(), {
    ...base,
    httpOnly: false,
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearSessionCookies(res: Response): void {
  res.clearCookie(COOKIE_ACCESS, { ...base, httpOnly: true });
  res.clearCookie(COOKIE_REFRESH, { ...base, httpOnly: true });
  res.clearCookie(COOKIE_CSRF, { ...base, httpOnly: false });
}
