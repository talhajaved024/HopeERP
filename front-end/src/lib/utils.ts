import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Builds `?a=1&b=2`, skipping empty / null / undefined values. */
export function toQueryString(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const out = search.toString();
  return out ? `?${out}` : "";
}

/**
 * Whether a URL value looks like a lookup code (status, method, role…). The lists themselves come
 * from the database; the API rejects a well-formed code that is not in them.
 */
export function isLookupCode(value: string): boolean {
  return /^[a-z][a-z0-9_]{1,39}$/.test(value);
}
