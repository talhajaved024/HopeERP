const DEFAULT_NEXT = "/dashboard";

/**
 * Sanitises a `?next=` value. Only same-origin relative paths are accepted:
 * it must start with exactly one `/`, and may not contain a backslash or control
 * characters (browsers normalise `/\` to `//`, which would be an open redirect).
 */
export function sanitizeNext(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return null;
  if (!value.startsWith("/")) return null;
  if (value.startsWith("//") || value.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const base = "http://portal.invalid";
    const url = new URL(value, base);
    if (url.origin !== base) return null;
    const path = url.pathname;
    if (path === "/login" || path === "/mfa" || path.startsWith("/bff/") || path.startsWith("/_next/")) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function nextOrDefault(value: string | null | undefined): string {
  return sanitizeNext(value) ?? DEFAULT_NEXT;
}

/** Why the visitor was sent to sign in, shown on the login screen. */
export type LoginReason = "two-step";

export function loginUrl(next?: string | null, reason?: LoginReason): string {
  const safe = sanitizeNext(next);
  const query = [safe ? `next=${encodeURIComponent(safe)}` : null, reason ? `reason=${reason}` : null].filter(Boolean);
  return query.length > 0 ? `/login?${query.join("&")}` : "/login";
}
