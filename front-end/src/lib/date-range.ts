import { DISPLAY_TIME_ZONE } from "@/lib/format";

/**
 * URL value of a date filter that the user emptied on purpose ("no limit on this side").
 * A date filter that is absent from the URL means "the default", which is the current month.
 */
export const ANY_DATE = "any";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const zoneParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: DISPLAY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
});

export interface DateRange {
  /** `YYYY-MM-DD`, or "" for no limit. */
  from: string;
  to: string;
}

/**
 * First and last day of the current month. The month is taken in the portal's display time
 * zone, not the machine's, so the server render and the browser agree on it.
 */
export function currentMonthRange(now: Date = new Date()): DateRange {
  const parts = zoneParts.formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  return { from: `${prefix}-01`, to: `${prefix}-${String(lastDay).padStart(2, "0")}` };
}

export interface ResolvedDateRange extends DateRange {
  /** Both sides are what a visit without date filters shows. */
  isDefault: boolean;
}

/**
 * The dates a grid filters by, from its `from` / `to` URL values:
 *   absent or unreadable → the default (start / end of the current month)
 *   ANY_DATE             → no limit on that side
 *   `YYYY-MM-DD`         → that date
 * `defaults: false` turns the default into "no limit" (a grid opened to follow one record).
 */
export function resolveDateRange(
  from: string,
  to: string,
  options: { now?: Date; defaults?: boolean } = {},
): ResolvedDateRange {
  const month = options.defaults === false ? { from: "", to: "" } : currentMonthRange(options.now);
  const side = (value: string, fallback: string) =>
    value === ANY_DATE ? "" : ISO_DATE.test(value) ? value : fallback;
  const range = { from: side(from, month.from), to: side(to, month.to) };
  return { ...range, isDefault: range.from === month.from && range.to === month.to };
}

/**
 * What to put in the URL when the user changes one date field: nothing when it equals the
 * default (keeps links short and makes them follow the month), ANY_DATE when it was emptied.
 */
export function dateParam(value: string, fallback: string): string | null {
  if (!value) return fallback ? ANY_DATE : null;
  return value === fallback ? null : value;
}
