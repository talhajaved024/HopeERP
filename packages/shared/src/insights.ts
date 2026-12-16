import { z } from "zod";
import { dateSchema, idSchema, optionalText, paginationQuerySchema } from "./common";
import { EXPORT_FORMATS, EXPORT_RESOURCES, type ProjectStatus } from "./constants";
import type { ReceiptStatus } from "./receipts";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

// ---------- Dashboard -------------------------------------------------

export interface DashboardMonth {
  /** First day of the month, `YYYY-MM-01`. */
  month: string;
  /** Donations dated in the month. */
  pledged: string;
  /** What has been paid so far on those donations. */
  collected: string;
  donations: number;
}

/** Money is never converted between currencies, so every figure is reported per currency. */
export interface DashboardCurrency {
  currency: string;
  /** Paid so far on donations dated this month / last month. */
  collectedThisMonth: string;
  collectedLastMonth: string;
  /** Unpaid balance of pending and partially paid donations (live). */
  outstanding: string;
  outstandingDonations: number;
  /** The last six months, oldest first; months without donations are zero. */
  monthly: DashboardMonth[];
}

/** GET /dashboard/summary */
export interface DashboardSummary {
  /** When the monthly figures were last recalculated (they refresh every 10 minutes). */
  asOf: string;
  /** Busiest currency first. Empty when there are no donations yet. */
  currencies: DashboardCurrency[];
  /** Projects per status (live). */
  pipeline: Record<ProjectStatus, number>;
  /** Funded and in-progress projects. */
  activeProjects: number;
  /** Families recorded on completed projects. */
  familiesServed: number;
}

// ---------- Global search (⌘K) ----------------------------------------

export const searchQuerySchema = z.object({
  q: z.string().trim().min(2, "Type at least two characters").max(100),
});

/** GET /search — top five of each kind the caller is allowed to see. */
export interface SearchResults {
  donors: { id: string; donorCode: string; fullName: string }[];
  projects: { id: string; projectCode: string; title: string; status: ProjectStatus }[];
  receipts: { id: string; receiptNo: string; donorName: string; status: ReceiptStatus; donationId: string }[];
}

// ---------- Audit log -------------------------------------------------

export const auditListQuerySchema = paginationQuerySchema.extend({
  table: optionalText(63),
  recordId: z.preprocess(emptyToUndefined, idSchema.optional()),
  actorId: z.preprocess(emptyToUndefined, idSchema.optional()),
  action: optionalText(60),
  from: z.preprocess(emptyToUndefined, dateSchema.optional()),
  to: z.preprocess(emptyToUndefined, dateSchema.optional()),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;

export interface AuditEntry {
  id: number;
  occurredAt: string;
  actorId: string | null;
  /** Null for system actions and for accounts that no longer exist. */
  actorName: string | null;
  /** Set when a super user made the change while acting in this user's portal. */
  onBehalfOfId: string | null;
  onBehalfOfName: string | null;
  /** INSERT / UPDATE / DELETE from the row triggers, or a named event such as AUTH_LOGIN. */
  action: string;
  tableName: string | null;
  recordId: string | null;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  ipAddress: string | null;
}

// ---------- Exports ---------------------------------------------------

export const exportResourceSchema = z.enum(EXPORT_RESOURCES);
export type ExportResource = z.infer<typeof exportResourceSchema>;


export const exportParamsSchema = z.object({ resource: exportResourceSchema });

/** POST /exports/:resource — `filters` are the same ones the resource's list endpoint accepts. */
export const exportBodySchema = z.object({
  format: z.enum(EXPORT_FORMATS).default("csv"),
  filters: z.record(z.string(), z.string().max(200)).default({}),
});
export type ExportBody = z.infer<typeof exportBodySchema>;
