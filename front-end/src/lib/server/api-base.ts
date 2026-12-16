import "server-only";

const DEFAULT_API_URL = "http://localhost:8180/v1";

/** Base URL of the Express API (`…/v1`), without a trailing slash. Server-side only. */
export function apiBaseUrl(): string {
  return (process.env.API_INTERNAL_URL ?? DEFAULT_API_URL).replace(/\/+$/, "");
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Reuses a sane inbound request id, otherwise mints one. */
export function ensureRequestId(candidate: string | null | undefined): string {
  return candidate && REQUEST_ID.test(candidate) ? candidate : crypto.randomUUID();
}

/**
 * The portal's public origin as the browser sees it. `PORTAL_ORIGIN` wins; otherwise it is
 * derived from the forwarded/Host headers (which page scripts cannot forge).
 */
export function portalOrigin(headers: Headers, fallbackUrl: URL): string {
  const configured = process.env.PORTAL_ORIGIN;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fall through to header-derived origin */
    }
  }
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host");
  const proto =
    headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || fallbackUrl.protocol.replace(":", "");
  if (host) {
    try {
      return new URL(`${proto}://${host}`).origin;
    } catch {
      /* fall through */
    }
  }
  return fallbackUrl.origin;
}
