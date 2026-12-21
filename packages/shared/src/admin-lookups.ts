import { z } from "zod";
import { nullableText, optionalText } from "./common";
import { projectSeriesSchema, type ProjectSeries } from "./project-serials";

/**
 * Lookups an administrator manages in Admin → Lookups (migration 0032). The form fields that use
 * them read the active entries from GET /v1/lookups; this file is the management side.
 *
 *   project_names     approved project names (the project form's Title)
 *   project_types     project types (the project form's Type); each belongs to a project name
 *   payment_methods   "Paid Via": where money is received, with the account's bank details
 *   donation_sources  where a donation came from
 */
export const LOOKUP_LISTS = ["project_names", "payment_methods", "project_types", "donation_sources"] as const;
export type LookupList = (typeof LOOKUP_LISTS)[number];

export const lookupListSchema = z.enum(LOOKUP_LISTS);
export const lookupListParamsSchema = z.object({ list: lookupListSchema });
export const lookupItemParamsSchema = z.object({
  list: lookupListSchema,
  code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
});

/** The longest label each list accepts (mirrors the database checks). */
export const LOOKUP_LABEL_MAX: Record<LookupList, number> = {
  project_names: 200,
  project_types: 80,
  payment_methods: 60,
  donation_sources: 60,
};

/** `project_types` only: the project name (its code) the type belongs to. Ignored for other lists. */
const projectCode = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, "Choose the project this type belongs to");

const label = z.string().trim().min(2, "Enter a name of at least 2 characters").max(200);

/** Bank details: only meaningful for `payment_methods`, ignored for the other lists. */
const bankFields = {
  bankName: nullableText(120),
  accountTitle: nullableText(160),
  accountNumber: nullableText(60),
  details: nullableText(500),
};

/** POST /admin/lookups/:list */
export const lookupItemCreateSchema = z.object({
  label,
  /** Required by the API for `project_types`. */
  projectCode: projectCode.optional(),
  /** `project_types` only. Left out: taken from the name (`serialSeriesFor`). null: no series. */
  serialSeries: projectSeriesSchema.nullable().optional(),
  bankName: optionalText(120),
  accountTitle: optionalText(160),
  accountNumber: optionalText(60),
  details: optionalText(500),
});
export type LookupItemCreate = z.infer<typeof lookupItemCreateSchema>;
export type LookupItemCreateInput = z.input<typeof lookupItemCreateSchema>;

/** PATCH /admin/lookups/:list/:code. Entries are switched off (`isActive: false`), never deleted. */
export const lookupItemUpdateSchema = z
  .object({
    label: label.optional(),
    /** Moves a project type to another project, or links one that has none. It cannot be unlinked. */
    projectCode: projectCode.optional(),
    /** For projects created from now on; existing projects keep their serial. */
    serialSeries: projectSeriesSchema.nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(30_000).optional(),
    ...bankFields,
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Provide at least one field to update",
  });
export type LookupItemUpdate = z.infer<typeof lookupItemUpdateSchema>;

/** One entry as the management screen shows it (inactive ones included). */
export interface LookupItem {
  /** Stable short name made from the first label; what records refer to. Never changes. */
  code: string;
  label: string;
  sortOrder: number;
  isActive: boolean;
  /** `project_types` only: the project it belongs to; null while not linked, and in other lists. */
  projectCode: string | null;
  /** `project_types` only: see `ProjectTypeOption.serialSeries`. */
  serialSeries: ProjectSeries | null;
  /** `payment_methods` only; null elsewhere. */
  bankName: string | null;
  accountTitle: string | null;
  accountNumber: string | null;
  details: string | null;
}

/**
 * The short name for a new entry: lower-case letters, digits and underscores, starting with a
 * letter ("HC UBL" → "hc_ubl"). The API adds a number when it is already taken.
 */
export function lookupCodeFrom(text: string): string {
  const slug = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  const safe = /^[a-z]/.test(slug) ? slug : `x_${slug}`.replace(/_+$/, "");
  return safe.length >= 2 ? safe : `${safe}_item`.slice(0, 40);
}
