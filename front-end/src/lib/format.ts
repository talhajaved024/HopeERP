import Decimal from "decimal.js";

const LOCALE = "en";
/** Timestamps are shown in one fixed zone so server and client render identically. */
export const DISPLAY_TIME_ZONE = "Asia/Karachi";
const PLACEHOLDER = "—";

const SIGNED_DECIMAL = /^-?\d+(\.\d+)?$/;

const moneyFormatters = new Map<string, Intl.NumberFormat>();

function moneyFormatter(currency: string): Intl.NumberFormat {
  const key = currency.toUpperCase();
  let formatter = moneyFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(LOCALE, {
      style: "currency",
      currency: key,
      currencyDisplay: "code",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    moneyFormatters.set(key, formatter);
  }
  return formatter;
}

/**
 * Formats a decimal-string amount ("150000.00") as "PKR 150,000.00".
 * The string is handed to Intl as-is (exact decimal formatting) — never via a JS float.
 */
export function formatMoney(amount: string | null | undefined, currency: string): string {
  if (typeof amount !== "string") return PLACEHOLDER;
  const value = amount.trim();
  if (!SIGNED_DECIMAL.test(value)) return PLACEHOLDER;
  try {
    return moneyFormatter(currency)
      .format(value as Intl.StringNumericLiteral)
      .replace(/ /g, " ");
  } catch {
    return `${currency} ${value}`;
  }
}

/** Parses user-typed money into a Decimal, or null when it is not a plain decimal number. */
export function parseMoney(input: string | null | undefined): Decimal | null {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  return new Decimal(value);
}

/** Decimal → API string with exactly two decimals. */
export function toMoneyString(value: Decimal): string {
  return value.toFixed(2);
}

/** a − b for decimal strings, as a two-decimal string. */
export function subtractMoney(a: string, b: string): string {
  return toMoneyString(new Decimal(a).minus(new Decimal(b)));
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const dateInZoneFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: DISPLAY_TIME_ZONE,
});

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: DISPLAY_TIME_ZONE,
});

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Formats `YYYY-MM-DD` (calendar date, no zone shift) or an ISO timestamp as "24 Nov 2026". */
export function formatDate(value: string | null | undefined): string {
  if (!value) return PLACEHOLDER;
  const match = DATE_ONLY.exec(value);
  if (match) {
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(match[3])) return PLACEHOLDER;
    return dateFormatter.format(date);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return PLACEHOLDER;
  return dateInZoneFormatter.format(date);
}

/** Formats an ISO timestamp as "24 Nov 2026, 14:05" in the display time zone. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return PLACEHOLDER;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return PLACEHOLDER;
  return dateTimeFormatter.format(date);
}

/** Today's calendar date in the user's own zone, as `YYYY-MM-DD` (for date inputs). */
export function todayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

const relativeFormatter = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto", style: "short" });
const RELATIVE_STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  // [unit, how many of it make the next unit]
  ["minute", 60],
  ["hour", 24],
  ["day", 7],
];

/**
 * "just now", "5 min. ago", "3 hr. ago", "yesterday"; older than four weeks: the date.
 * `now` is a parameter so lists re-render with one clock and tests are deterministic.
 */
export function formatRelativeTime(value: string, now: number = Date.now()): string {
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return PLACEHOLDER;
  let amount = Math.round((at - now) / 1000);
  if (Math.abs(amount) < 45) return "just now";
  amount = Math.round(amount / 60);
  for (const [unit, size] of RELATIVE_STEPS) {
    if (Math.abs(amount) < size) return relativeFormatter.format(amount, unit);
    amount = Math.round(amount / size);
  }
  return Math.abs(amount) < 4 ? relativeFormatter.format(amount, "week") : formatDate(value);
}
