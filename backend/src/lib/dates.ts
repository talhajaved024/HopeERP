/**
 * Drizzle returns timestamptz as PostgreSQL text ("2026-08-03 10:15:00.123456+00").
 * The raw string keeps microseconds (needed for keyset cursors); JSON responses use ISO-8601.
 */
export function toIso(pgTimestamp: string): string {
  const normalised = pgTimestamp
    .replace(" ", "T")
    .replace(/([+-]\d{2})$/, "$1:00")
    .replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const date = new Date(normalised);
  if (Number.isNaN(date.getTime())) throw new Error("Unparseable timestamp from database");
  return date.toISOString();
}

export function toIsoOrNull(pgTimestamp: string | null): string | null {
  return pgTimestamp === null ? null : toIso(pgTimestamp);
}

/** "2026-08-03" → "3 August 2026", for messages. */
export function longDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}
