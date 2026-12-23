import "server-only";
import { apiArea, sessionCookies } from "./server/session-cookies";
import { viewPrefix } from "@/lib/view-as";
import { cookies, headers } from "next/headers";
import { ApiError, networkProblem, parseRetryAfter, readErrorResponse } from "@/lib/problem";
import { apiBaseUrl, ensureRequestId } from "@/lib/server/api-base";

export { ApiError };

/**
 * A short "too many requests" / "busy" answer to a read is waited out once (at most this many
 * seconds), so a page render does not fail on a momentary limit. Longer waits are not: the
 * portal layout then shows the "busy" screen, which retries by itself.
 */
const MAX_RETRY_WAIT_SECONDS = 3;
const RETRYABLE_STATUSES = new Set([429, 503]);

export interface ApiRequestInit {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** JSON-serialisable body. */
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/**
 * Server-side call to the Express API. Forwards the visitor's cookies and the request id,
 * never caches, and returns parsed JSON (or `undefined` for 204).
 * Throws `ApiError` carrying the RFC 9457 problem document on any non-2xx response.
 *
 * Server Components only read; writes go through the browser → /bff path so the CSRF
 * double-submit and Origin checks apply.
 */
export async function apiFetch<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const [jar, incoming] = await Promise.all([cookies(), headers()]);

  const requestHeaders = new Headers(init.headers);
  requestHeaders.set("accept", "application/json");
  requestHeaders.set("x-request-id", ensureRequestId(incoming.get("x-request-id")));
  const area = apiArea(path);
  const cookieHeader = sessionCookies(jar.toString(), area);
  if (cookieHeader) requestHeaders.set("cookie", cookieHeader);
  const userAgent = incoming.get("user-agent");
  if (userAgent) requestHeaders.set("user-agent", userAgent);
  const forwardedFor = incoming.get("x-forwarded-for");
  if (forwardedFor) requestHeaders.set("x-forwarded-for", forwardedFor);

  let body: string | undefined;
  if (init.body !== undefined) {
    requestHeaders.set("content-type", "application/json");
    body = JSON.stringify(init.body);
  }

  const method = init.method ?? "GET";
  const url = `${apiBaseUrl()}${area === "staff" ? viewPrefix(incoming.get("x-hope-path") ?? "") : ""}${path.startsWith("/") ? path : `/${path}`}`;
  const send = async (): Promise<Response> => {
    try {
      return await fetch(url, { method, headers: requestHeaders, body, cache: "no-store", redirect: "manual", signal: init.signal });
    } catch {
      throw new ApiError({ ...networkProblem(), status: 502 });
    }
  };

  let response = await send();
  if (method === "GET" && RETRYABLE_STATUSES.has(response.status)) {
    const wait = parseRetryAfter(response.headers.get("retry-after"));
    if (wait !== null && wait <= MAX_RETRY_WAIT_SECONDS) {
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, Math.max(wait, 0.2) * 1000));
      response = await send();
    }
  }

  if (!response.ok) throw await readErrorResponse(response);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
