import "server-only";
import { sessionCookies, type SessionArea } from "./session-cookies";
import { createHash } from "node:crypto";
import {
  COOKIE_CSRF,
  COOKIE_VENDOR_REFRESH,
  COOKIE_VENDOR_CSRF,
  VENDOR_API_PREFIX,
  COOKIE_DONOR_CSRF,
  COOKIE_DONOR_REFRESH,
  COOKIE_REFRESH,
  CSRF_HEADER,
  DONOR_API_PREFIX,
} from "@hope/shared";
import { readCookie } from "@/lib/csrf";
import { apiBaseUrl } from "@/lib/server/api-base";

export type { SessionArea } from "./session-cookies";

/**
 * On failure `setCookies` carries the API's cookie deletions (a revoked or expired session): they
 * must reach the browser, or it keeps presenting the dead refresh token — and every presentation
 * of a revoked token is reported as a stolen session.
 */
export type RefreshResult = { ok: true; setCookies: string[] } | { ok: false; status: number; setCookies: string[] };

export interface RefreshInput {
  /** Raw `Cookie` header of the incoming request. */
  cookieHeader: string;
  /** Portal origin, sent as `Origin` (the API validates it against its allow-list). */
  origin: string;
  requestId: string;
  userAgent?: string | null;
  forwardedFor?: string | null;
}

const AREAS = {
  vendor: { refreshCookie: COOKIE_VENDOR_REFRESH, csrfCookie: COOKIE_VENDOR_CSRF, path: `${VENDOR_API_PREFIX}/auth/refresh` },
  staff: { refreshCookie: COOKIE_REFRESH, csrfCookie: COOKIE_CSRF, path: "/auth/refresh" },
  donor: { refreshCookie: COOKIE_DONOR_REFRESH, csrfCookie: COOKIE_DONOR_CSRF, path: `${DONOR_API_PREFIX}/auth/refresh` },
} as const;

interface Entry {
  promise: Promise<RefreshResult>;
  expiresAt: number;
}

/**
 * Refresh tokens rotate on every use, and presenting an already-rotated token revokes the whole
 * session family. Two requests carrying the same (old) cookie must therefore share ONE call to
 * the API. Results are keyed by the token's hash and kept briefly, so a request that was already
 * in flight with the old cookie receives the same rotated cookies instead of replaying it.
 *
 * The map lives on globalThis so the proxy bundle and the /bff route bundle share it. It only
 * covers a single Node process — see the report for the multi-instance caveat.
 */
const REUSE_WINDOW_MS = 10_000;
const STORE_KEY = Symbol.for("hope.portal.refresh-single-flight");

function store(): Map<string, Entry> {
  const holder = globalThis as typeof globalThis & { [STORE_KEY]?: Map<string, Entry> };
  holder[STORE_KEY] ??= new Map<string, Entry>();
  return holder[STORE_KEY];
}

function sweep(entries: Map<string, Entry>, now: number): void {
  for (const [key, entry] of entries) {
    if (entry.expiresAt <= now) entries.delete(key);
  }
}

async function callRefresh(input: RefreshInput, area: SessionArea): Promise<RefreshResult> {
  const headers = new Headers({
    cookie: sessionCookies(input.cookieHeader, area),
    origin: input.origin,
    accept: "application/json",
    "x-request-id": input.requestId,
  });
  const csrf = readCookie(input.cookieHeader, AREAS[area].csrfCookie);
  if (csrf) headers.set(CSRF_HEADER, csrf);
  if (input.userAgent) headers.set("user-agent", input.userAgent);
  if (input.forwardedFor) headers.set("x-forwarded-for", input.forwardedFor);

  try {
    const response = await fetch(`${apiBaseUrl()}${AREAS[area].path}`, {
      method: "POST",
      headers,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { ok: false, status: response.status, setCookies: response.headers.getSetCookie() };
    return { ok: true, setCookies: response.headers.getSetCookie() };
  } catch {
    return { ok: false, status: 502, setCookies: [] };
  }
}

export function refreshSession(input: RefreshInput, area: SessionArea = "staff"): Promise<RefreshResult> {
  const token = readCookie(input.cookieHeader, AREAS[area].refreshCookie);
  if (!token) return Promise.resolve({ ok: false, status: 401, setCookies: [] });

  const entries = store();
  const now = Date.now();
  sweep(entries, now);

  const key = `${area}:${createHash("sha256").update(token).digest("base64url")}`;
  const existing = entries.get(key);
  if (existing) return existing.promise;

  const promise = callRefresh(input, area).then((result) => {
    // Keep successes for the reuse window; drop failures so a later attempt can retry.
    if (result.ok) entries.set(key, { promise, expiresAt: Date.now() + REUSE_WINDOW_MS });
    else entries.delete(key);
    return result;
  });
  entries.set(key, { promise, expiresAt: now + 30_000 });
  return promise;
}
