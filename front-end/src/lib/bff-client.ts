import { browserViewPrefix } from "@/lib/view-as";
import { CSRF_HEADER, DONATION_FORM_API, IDEMPOTENCY_HEADER } from "@hope/shared";
import { getCsrfToken, isWriteMethod } from "@/lib/csrf";
import { ApiError, networkProblem, readErrorResponse } from "@/lib/problem";
import { loginUrl, type LoginReason } from "@/lib/safe-next";

export { ApiError };

export type BffMethod = "GET" | "POST" | "PATCH" | "DELETE";

export interface BffRequestInit {
  method?: BffMethod;
  /** JSON-serialisable body. */
  body?: unknown;
  /** Sent as the `Idempotency-Key` header (one key per opened form). */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Skip the refresh-and-retry dance (used by the auth endpoints themselves). */
  skipAuthRefresh?: boolean;
  /**
   * The signed-in person's own data (notifications): never prefixed with the portal being
   * viewed, even when called from a view.
   */
  own?: boolean;
}

const BFF_PREFIX = "/bff";
const REFRESH_PATH = "/auth/refresh";
const REFRESH_LOCK = "hope-auth-refresh";
/** Non-sensitive timestamp shared between tabs so they do not refresh back-to-back. */
const LAST_REFRESH_KEY = "hope.session.refreshed-at";
const RECENT_REFRESH_MS = 5_000;

/** Endpoints where a 401 is an answer ("wrong password"), not an expired session. */
const NO_REFRESH_PATHS = [
  "/auth/login",
  "/auth/mfa",
  "/auth/refresh",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/logout",
  DONATION_FORM_API,
];

function shouldTryRefresh(path: string): boolean {
  if (browserViewPrefix()) return false;
  const pathname = path.split("?")[0] ?? path;
  return !NO_REFRESH_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function readLastRefresh(): number {
  try {
    return Number(window.localStorage.getItem(LAST_REFRESH_KEY) ?? "0") || 0;
  } catch {
    return 0;
  }
}

/** Records that fresh session cookies were just issued (login, MFA or refresh). */
export function markSessionFresh(): void {
  try {
    window.localStorage.setItem(LAST_REFRESH_KEY, String(Date.now()));
  } catch {
    /* storage unavailable: only costs an extra refresh */
  }
}

export function msSinceSessionRefresh(): number {
  const last = readLastRefresh();
  return last === 0 ? Number.POSITIVE_INFINITY : Date.now() - last;
}

async function send(path: string, init: BffRequestInit): Promise<Response> {
  const method = init.method ?? "GET";
  const headers = new Headers({ accept: "application/json" });
  let body: string | undefined;
  if (init.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.body);
  }
  const publicForm = path.startsWith(DONATION_FORM_API + "/");
  if (!publicForm && isWriteMethod(method)) {
    const csrf = getCsrfToken();
    if (csrf) headers.set(CSRF_HEADER, csrf);
  }
  if (init.idempotencyKey) headers.set(IDEMPOTENCY_HEADER, init.idempotencyKey);

  try {
    return await fetch(`${BFF_PREFIX}${init.own ? "" : browserViewPrefix()}${path}`, {
      method,
      headers,
      body,
      credentials: publicForm ? "omit" : "same-origin",
      ...(publicForm && { referrerPolicy: "no-referrer" }),
      cache: "no-store",
      signal: init.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(networkProblem());
  }
}

async function doRefresh(startedAt: number): Promise<boolean> {
  // Another tab may have rotated the cookies while we waited for the lock. The cookie jar is
  // shared, so the retry will already carry the new session: do not rotate again.
  const last = readLastRefresh();
  if (last >= startedAt || Date.now() - last < RECENT_REFRESH_MS) return true;

  const response = await send(REFRESH_PATH, { method: "POST" });
  if (response.ok) {
    markSessionFresh();
    return true;
  }
  return false;
}

let inFlightRefresh: Promise<boolean> | null = null;

/**
 * Rotates the session cookies. Refresh tokens are single-use, so this is strictly single-flight:
 * one promise per tab, and a Web Lock across tabs when the browser supports it.
 * Resolves to false when the session can no longer be refreshed.
 */
export function refreshSession(): Promise<boolean> {
  if (browserViewPrefix()) return Promise.resolve(false);
  if (inFlightRefresh) return inFlightRefresh;
  const startedAt = Date.now();

  const run = async (): Promise<boolean> => {
    try {
      if (typeof navigator !== "undefined" && navigator.locks?.request) {
        return await navigator.locks.request(REFRESH_LOCK, () => doRefresh(startedAt));
      }
      return await doRefresh(startedAt);
    } catch {
      return false;
    }
  };

  inFlightRefresh = run().finally(() => {
    inFlightRefresh = null;
  });
  return inFlightRefresh;
}

/** Indirection so tests can observe navigations (jsdom's `location` cannot be spied on). */
export const browserNavigation = {
  assign(url: string): void {
    window.location.assign(url);
  },
};

export function redirectToLogin(reason?: LoginReason): void {
  if (browserViewPrefix()) { window.location.replace("/view-as/ended"); return; }
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;
  const next = `${window.location.pathname}${window.location.search}`;
  browserNavigation.assign(loginUrl(next, reason));
}

async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/**
 * Browser-side call to the portal's own `/bff/*` (never the API host).
 * - adds the CSRF header on writes,
 * - on 401 refreshes the session once (single-flight) and retries once,
 * - otherwise redirects to `/login?next=…`,
 * - throws `ApiError` with the RFC 9457 problem on failure.
 */
export async function bff<T>(path: string, init: BffRequestInit = {}): Promise<T> {
  let response = await send(path, init);

  if (response.status === 401 && !init.skipAuthRefresh && shouldTryRefresh(path)) {
    const refreshed = await refreshSession();
    if (refreshed) response = await send(path, init);
    if (!refreshed || response.status === 401) {
      const error = await readErrorResponse(response);
      redirectToLogin();
      throw error;
    }
  }

  if (!response.ok) {
    const error = await readErrorResponse(response);
    // The session lacks two-step verification its role now requires: sign in again (the
    // authenticator set-up follows), rather than failing every request on the screen.
    if (error.slug === "mfa-required" && !path.startsWith(DONATION_FORM_API + "/") && !browserViewPrefix()) redirectToLogin("two-step");
    throw error;
  }
  return parse<T>(response);
}

export const bffGet = <T>(path: string, signal?: AbortSignal, init: Omit<BffRequestInit, "method" | "body" | "signal"> = {}) =>
  bff<T>(path, { ...init, signal });
export const bffPost = <T>(path: string, body?: unknown, init: Omit<BffRequestInit, "method" | "body"> = {}) =>
  bff<T>(path, { ...init, method: "POST", body });
export const bffPatch = <T>(path: string, body: unknown) => bff<T>(path, { method: "PATCH", body });
export const bffDelete = <T = void>(path: string) => bff<T>(path, { method: "DELETE" });
