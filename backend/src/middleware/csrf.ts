import type { RequestHandler } from "express";
import { COOKIE_CSRF, COOKIE_DONOR_CSRF, CSRF_HEADER, DONATION_FORM_API, DONOR_API_PREFIX } from "@hope/shared";
import { getEnv } from "../config/env";
import { randomToken, safeEqual, signValue, unsignValue } from "../lib/crypto";
import { forbidden } from "../lib/problem";

const UNSAFE = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/**
 * Endpoints called before a session (and therefore a CSRF cookie) exists. They still get the
 * Origin check; they are also rate limited and require a credential in the body.
 */
const TOKEN_EXEMPT = new Set([
  "/v1/auth/login",
  "/v1/auth/mfa",
  "/v1/auth/mfa/enroll",
  "/v1/auth/forgot-password",
  "/v1/auth/reset-password",
  "/v1/auth/reset-password/check",
  "/v1/auth/invite/check",
  "/v1/auth/invite/accept",
  // The public donation form: the link's token is the credential.
  `/v1${DONATION_FORM_API}/open`,
  `/v1${DONATION_FORM_API}/phone`,
  `/v1${DONATION_FORM_API}/proof-uploads`,
  `/v1${DONATION_FORM_API}/submissions`,
  // Donor portal, before a donor session exists.
  `/v1${DONOR_API_PREFIX}/auth/register`,
  `/v1${DONOR_API_PREFIX}/auth/verify-email`,
  `/v1${DONOR_API_PREFIX}/auth/resend-verification`,
  `/v1${DONOR_API_PREFIX}/auth/login`,
  `/v1${DONOR_API_PREFIX}/auth/forgot-password`,
  `/v1${DONOR_API_PREFIX}/auth/reset-password`,
  `/v1${DONOR_API_PREFIX}/auth/check-link`,
  `/v1${DONOR_API_PREFIX}/auth/setup/check`,
  `/v1${DONOR_API_PREFIX}/auth/setup`,
]);

/** Donor portal requests carry the donor session's own CSRF cookie, never the staff one. */
const DONOR_PATH = new RegExp(`^/v1${DONOR_API_PREFIX}(?:/|$)`);

/** Signed so a cookie planted by a sibling origin cannot be turned into a valid token. */
export function issueCsrfToken(): string {
  return signValue("csrf", randomToken(24));
}

/**
 * Step 7: on state-changing requests the `Origin` header must be in the allow-list and the
 * `x-csrf-token` header must equal the `__Host-hope_csrf` cookie (signed double-submit).
 */
export const csrf: RequestHandler = (req, res, next) => {
  if (!UNSAFE.has(req.method)) return next();

  const origin = req.headers.origin;
  if (typeof origin !== "string" || !getEnv().corsOrigins.includes(origin)) {
    res.locals.securityKind = "origin_rejected"; // recorded by security monitoring
    res.locals.securityDetail = typeof origin === "string" ? `origin ${origin}` : "no origin";
    return next(forbidden("Request origin is not allowed"));
  }
  if (TOKEN_EXEMPT.has(req.path.replace(/\/$/, ""))) return next();

  const header = req.headers[CSRF_HEADER];
  const cookie = (req.cookies as Record<string, unknown>)[DONOR_PATH.test(req.path) ? COOKIE_DONOR_CSRF : COOKIE_CSRF];
  if (
    typeof header !== "string" ||
    typeof cookie !== "string" ||
    !safeEqual(header, cookie) ||
    unsignValue("csrf", cookie) === undefined
  ) {
    res.locals.securityKind = "csrf_rejected";
    return next(forbidden("Missing or invalid CSRF token"));
  }
  next();
};
