import { apiArea, sessionCookies } from "@/lib/server/session-cookies";
import { viewPrefix } from "@/lib/view-as";
import type { NextRequest } from "next/server";
import { CSRF_HEADER, DONOR_API_PREFIX, IDEMPOTENCY_HEADER, IMPORT_MAX_BYTES, PROBLEM_BASE_URL, type Problem } from "@hope/shared";
import { apiBaseUrl, ensureRequestId, portalOrigin } from "@/lib/server/api-base";
import { refreshSession } from "@/lib/server/refresh-session";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 100 * 1024;
const SAFE_SEGMENT = /^[A-Za-z0-9._~-]+$/;

/** Request headers relayed to the API. Everything else (incl. hop-by-hop headers) is dropped. */
const FORWARDED_REQUEST_HEADERS = [
  "content-type",
  "accept",
  CSRF_HEADER,
  IDEMPOTENCY_HEADER,
  "origin",
  "user-agent",
  "x-forwarded-for",
  // Client traits for the API's security monitoring (following one client across IPs).
  "accept-language",
  "sec-ch-ua",
  "sec-ch-ua-platform",
] as const;

/** Response headers relayed to the browser (Set-Cookie is handled separately). */
const RELAYED_RESPONSE_HEADERS = ["content-type", "content-disposition", "retry-after", "x-request-id"] as const;

type RouteContext = { params: Promise<{ path: string[] }> };

/**
 * The bell is always the signed-in person's own, and the donor and vendor portals have nothing to do with staff
 * views: neither is ever scoped to a portal being viewed.
 */
const OWN_SESSION_PATH = /^(?:notifications|donor-portal|vendor-portal)(?:\/|$)/;
const DONOR_API = DONOR_API_PREFIX.slice(1);
/**
 * Google sends the browser back here after sign-in: a cross-site top-level navigation by design.
 * It is protected by the signed `state` the API checks, not by the same-origin rule.
 */
const GOOGLE_CALLBACK_PATH = `${DONOR_API}/auth/google/callback`;
/** Server-Sent Events: relayed as they arrive, without the 30 s limit of ordinary calls. */
const STREAM_PATH = "notifications/stream";
/** File downloads built by the API as it reads the list (also inside a viewed portal). */
const EXPORT_PATH = /(?:^|\/)exports\/[^/]+$/;
/** Longest an export may take end to end; the browser leaving ends it sooner. */
const EXPORT_TIMEOUT_MS = 5 * 60_000;

function problem(status: number, slug: string, title: string, detail: string, requestId: string): Response {
  const body: Problem = { type: `${PROBLEM_BASE_URL}${slug}`, title, status, detail, requestId };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/problem+json",
      "cache-control": "no-store",
      "x-request-id": requestId,
    },
  });
}

async function readBody(request: NextRequest, maxBytes: number): Promise<ArrayBuffer | null | "too-large"> {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) return "too-large";
  if (!request.body) return null;

  // Stream with a hard cap, so a missing/lying Content-Length cannot make us buffer more.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return "too-large";
    }
    chunks.push(value);
  }
  if (total === 0) return null;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

async function forward(request: NextRequest, context: RouteContext): Promise<Response> {
  const requestId = ensureRequestId(request.headers.get("x-request-id"));
  const { path } = await context.params;

  if (path.length === 0 || path.some((s) => s === "." || s === ".." || !SAFE_SEGMENT.test(s))) {
    return problem(404, "not-found", "Not found", "Unknown API path.", requestId);
  }

  // Same-origin only. Browsers attach Origin to every state-changing request; if it is
  // present it must be ours. Fetch-metadata gives a second, independent signal.
  const expectedOrigin = portalOrigin(request.headers, request.nextUrl);
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  const fromGoogle = request.method === "GET" && path.join("/") === GOOGLE_CALLBACK_PATH;
  if (!fromGoogle && ((origin !== null && origin !== expectedOrigin) || fetchSite === "cross-site")) {
    return problem(403, "forbidden", "Forbidden", "Cross-origin requests are not allowed.", requestId);
  }
  const isWrite = request.method !== "GET" && request.method !== "HEAD";
  if (isWrite && origin === null && fetchSite !== "same-origin") {
    return problem(403, "forbidden", "Forbidden", "Missing Origin header.", requestId);
  }

  const area = apiArea(path.join("/"));
  const cookieHeader = sessionCookies(request.headers.get("cookie") ?? "", area);
  // Also scope document links and native fetch calls originating on a viewed page.
  const referer = request.headers.get("referer");
  const from = referer ? URL.parse(referer) : null;
  const scope = from?.origin === expectedOrigin ? viewPrefix(from.pathname) : "";
  let relative = path.join("/");
  if (scope && !OWN_SESSION_PATH.test(relative) && !relative.startsWith(scope.slice(1) + "/")) relative = scope.slice(1) + "/" + relative;
  const isStream = relative === STREAM_PATH && request.method === "GET";
  const isExport = EXPORT_PATH.test(relative) && request.method === "POST";

  // Refresh rotates the token: share one in-flight call per token with proxy.ts.
  const refreshArea = /^(?:(?:donor|vendor)-portal\/)?auth\/refresh$/.test(relative) ? area : null;
  if (refreshArea && request.method === "POST") {
    const result = await refreshSession(
      {
        cookieHeader,
        origin: expectedOrigin,
        requestId,
        userAgent: request.headers.get("user-agent"),
        forwardedFor: request.headers.get("x-forwarded-for"),
      },
      refreshArea,
    );
    if (!result.ok) {
      const status = result.status === 502 ? 502 : 401;
      const failed =
        status === 502
          ? problem(502, "bad-gateway", "Service unavailable", "The API could not be reached.", requestId)
          : problem(401, "unauthorized", "Not signed in", "Your session has ended.", requestId);
      // The API's cookie deletions: the browser must stop presenting a dead session.
      for (const cookie of result.setCookies) failed.headers.append("set-cookie", cookie);
      return failed;
    }
    const headers = new Headers({ "cache-control": "no-store", "x-request-id": requestId });
    for (const cookie of result.setCookies) headers.append("set-cookie", cookie);
    return new Response(null, { status: 204, headers });
  }

  // Everything is small JSON except the one file endpoint: the spreadsheet import (CSV text).
  const isImport = relative === "imports/spreadsheet" && request.method === "POST";
  const body = await readBody(request, isImport ? IMPORT_MAX_BYTES : MAX_BODY_BYTES);
  if (body === "too-large") {
    return problem(
      413,
      "payload-too-large",
      "Request too large",
      isImport ? "The file is larger than 5 MB." : "The request body exceeds 100 kB.",
      requestId,
    );
  }

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (cookieHeader) headers.set("cookie", cookieHeader);
  headers.set("x-request-id", requestId);

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBaseUrl()}/${relative}${request.nextUrl.search}`, {
      method: request.method,
      headers,
      body: body ?? undefined,
      cache: "no-store",
      redirect: "manual",
      // A stream lasts until the browser leaves (or the API ends it); an export until the browser
      // leaves or its own, longer limit; everything else 30 s.
      signal: isStream
        ? request.signal
        : isExport
          ? AbortSignal.any([request.signal, AbortSignal.timeout(EXPORT_TIMEOUT_MS)])
          : AbortSignal.timeout(30_000),
    });
  } catch {
    return problem(502, "bad-gateway", "Service unavailable", "The API could not be reached.", requestId);
  }

  const responseHeaders = new Headers({ "cache-control": "no-store" });
  for (const name of RELAYED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  if (!responseHeaders.has("x-request-id")) responseHeaders.set("x-request-id", requestId);
  responseHeaders.set("x-content-type-options", "nosniff");

  // Downloads: the API answers 302 to a short-lived signed storage URL; pass the target on.
  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get("location");
    if (location && /^https?:\/\//i.test(location)) responseHeaders.set("location", location);
  }
  // Document previews are HTML served from the portal's own origin, so they must stay inert:
  // relay the API's sandboxing policy, and impose one if it is ever missing.
  if (/^text\/html/i.test(upstream.headers.get("content-type") ?? "")) {
    responseHeaders.set(
      "content-security-policy",
      upstream.headers.get("content-security-policy") ?? "default-src 'none'; sandbox",
    );
  }
  for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append("set-cookie", cookie);

  if (isStream && upstream.ok && upstream.body) {
    responseHeaders.set("cache-control", "no-cache, no-store, no-transform");
    responseHeaders.set("x-accel-buffering", "no");
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  }

  // An export is as long as the list behind it. Relayed chunk by chunk as the API produces it:
  // the portal never holds the file in memory, a slow browser slows the API down (back-pressure),
  // and a browser that leaves cancels the upstream request (security assessment SEC-007).
  // A refused export (4xx/5xx) is a small problem document and takes the ordinary path below.
  if (isExport && upstream.ok && upstream.body) {
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  }

  const hasBody = upstream.status !== 204 && upstream.status !== 304 && request.method !== "HEAD";
  return new Response(hasBody ? await upstream.arrayBuffer() : null, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
export const DELETE = forward;
