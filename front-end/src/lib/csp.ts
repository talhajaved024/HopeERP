export interface CspOptions {
  nonce: string;
  isDev: boolean;
  /** Origin of the object storage that serves signed image URLs, if any. */
  storageHost?: string | null;
  /** Origin of the map tile server, if the map is enabled. */
  mapTileOrigin?: string | null;
}

/**
 * Per-request nonce CSP (docs/01-frontend.md §6).
 *
 * Deviation from the spec text: `style-src-attr 'unsafe-inline'` is added. Radix (popper
 * positioning), Motion, Sonner and TanStack Virtual render `style="…"` attributes into the
 * server HTML, which a nonce cannot cover. `<style>` elements and stylesheets still require
 * the nonce or same origin, so injected style *sheets* stay blocked.
 *
 * Development only: `'unsafe-eval'` (React debugging), `ws:` (HMR), inline <style> elements
 * (Next dev overlay) and no `upgrade-insecure-requests`.
 */
export function buildCsp({ nonce, isDev, storageHost, mapTileOrigin }: CspOptions): string {
  const img = ["'self'", "blob:", "data:"];
  const connect = ["'self'"];
  // Signed storage URLs: project photos are displayed from, and uploaded straight to, storage.
  if (storageHost) {
    img.push(storageHost);
    connect.push(storageHost);
  }
  // Projects map: MapLibre fetches raster tiles and decodes them in a worker.
  if (mapTileOrigin) {
    img.push(mapTileOrigin);
    connect.push(mapTileOrigin);
  }
  if (isDev) connect.push("ws:");

  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Next's dev tooling (error overlay, dev indicator) injects un-nonced <style> elements, and
    // 'unsafe-inline' is ignored whenever a nonce is present — so dev drops the style nonce.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    `img-src ${img.join(" ")}`,
    `connect-src ${connect.join(" ")}`,
    // Videos shared with donors play straight from signed storage URLs.
    `media-src ${["'self'", "blob:", ...(storageHost ? [storageHost] : [])].join(" ")}`,
    // MapLibre's tile worker (served from our own bundle; blob: covers its fallback loader).
    "worker-src 'self' blob:",
    // Receipt / report previews are framed from our own /bff endpoint, sandboxed by their own CSP.
    "frame-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ];
  if (!isDev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function securityHeaders(isDev: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Frame-Options": "DENY",
  };
  if (!isDev) headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains";
  return headers;
}
