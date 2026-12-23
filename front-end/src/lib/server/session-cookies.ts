import "server-only";
import {
  COOKIE_ACCESS, COOKIE_REFRESH, COOKIE_CSRF, DONOR_API_PREFIX, VENDOR_API_PREFIX,
  COOKIE_DONOR_ACCESS, COOKIE_DONOR_REFRESH, COOKIE_DONOR_CSRF,
  COOKIE_VENDOR_ACCESS, COOKIE_VENDOR_REFRESH, COOKIE_VENDOR_CSRF,
} from "@hope/shared";

const cookies = {
  staff: [COOKIE_ACCESS, COOKIE_REFRESH, COOKIE_CSRF],
  donor: [COOKIE_DONOR_ACCESS, COOKIE_DONOR_REFRESH, COOKIE_DONOR_CSRF],
  vendor: [COOKIE_VENDOR_ACCESS, COOKIE_VENDOR_REFRESH, COOKIE_VENDOR_CSRF],
};
export type SessionArea = keyof typeof cookies;

export function apiArea(path: string): SessionArea {
  const prefix = "/" + path.replace(/^\//, "").split(/[/?]/, 1)[0];
  return prefix === VENDOR_API_PREFIX ? "vendor" : prefix === DONOR_API_PREFIX ? "donor" : "staff";
}

// Keep unrelated cookies (e.g. sign-in state), but never send another portal's credentials.
export function sessionCookies(header: string, area: SessionArea): string {
  const excluded = Object.entries(cookies).flatMap(([key, names]) => key === area ? [] : names);
  return header.split(/;\s*/).filter(pair => !excluded.includes(pair.split("=", 1)[0] ?? "")).join("; ");
}
