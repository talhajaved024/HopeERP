import { COOKIE_CSRF, CSRF_HEADER } from "@hope/shared";

export { COOKIE_CSRF, CSRF_HEADER };

/** Reads one cookie value out of a `Cookie` header / `document.cookie` string. */
export function readCookie(cookieString: string, name: string): string | null {
  for (const part of cookieString.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * The CSRF token is deliberately a JS-readable cookie (double-submit pattern);
 * it is not a credential. Returns null on the server or when signed out.
 */
export function getCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  return readCookie(document.cookie, COOKIE_CSRF);
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isWriteMethod(method: string): boolean {
  return WRITE_METHODS.has(method.toUpperCase());
}
