import { z } from "zod";

/**
 * Project serials (migrations 0057 and 0058), as in the club's Excel files: FH01178-026 = F, series H,
 * 01 donor, 178th of the series, 2026. The API and database build them; nothing here formats one.
 *   H  H-Full, H-Half     M  M-Full, M-Half     S  Solar
 * Types without a series, and projects without a type, get HP-YYYY-NNNN.
 */
export const PROJECT_SERIES = ["H", "M", "S"] as const;
export type ProjectSeries = (typeof PROJECT_SERIES)[number];
export const projectSeriesSchema = z.enum(PROJECT_SERIES);
export const projectSeriesParamsSchema = z.object({ code: projectSeriesSchema });

export const SERIAL_NUMBER_MAX = 999_999;

/** GET /admin/project-series */
export interface ProjectSeriesInfo {
  code: ProjectSeries;
  /** "FH", "FM", "FS". */
  prefix: string;
  /** The last number used, in Excel or here. null: not entered yet, so this series gives no serials. */
  lastNumber: number | null;
  /** The highest number a project in this system has: `lastNumber` cannot go below it. */
  highestUsed: number | null;
  /** The serial the next project of this series gets, e.g. "FH00184-026"; null while not entered. */
  nextSerial: string | null;
}

/** PATCH /admin/project-series/:code */
export const projectSeriesUpdateSchema = z.object({
  lastNumber: z
    .number("Enter a whole number")
    .int("Enter a whole number")
    .min(0, "Enter 0 or a higher number")
    .max(SERIAL_NUMBER_MAX, "Enter a number of up to 6 digits"),
});
export type ProjectSeriesUpdate = z.infer<typeof projectSeriesUpdateSchema>;

/** The series a type's name asks for: what a new type gets unless one is chosen. */
export function serialSeriesFor(typeLabel: string): ProjectSeries | null {
  const label = typeLabel.trim();
  const pump = /^([hm])[\s-]*(?:full|half)$/i.exec(label)?.[1]?.toUpperCase();
  if (pump === "H" || pump === "M") return pump;
  return /^solar$/i.test(label) ? "S" : null;
}

/**
 * Finds a serial in a search text. The donor count changes, so a serial copied from an older
 * receipt no longer matches the project's code: series and number do. "FH01178-026", "fh 178".
 * The two digits after the letters may be the donor count or part of the number, so both are tried.
 */
export function serialSearch(text: string): { series: ProjectSeries; numbers: number[] } | null {
  const match = /^F([HMS])\s*-?\s*(\d{1,9})(?:-\d{1,3})?$/i.exec(text.trim());
  if (!match) return null;
  const digits = match[2] as string;
  const numbers = [Number(digits), ...(digits.length >= 4 ? [Number(digits.slice(2))] : [])];
  return { series: (match[1] as string).toUpperCase() as ProjectSeries, numbers: numbers.filter((n) => n > 0 && n <= SERIAL_NUMBER_MAX) };
}
