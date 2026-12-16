import { createLoader, parseAsString } from "nuqs/server";
import { GRID_PAGE_SIZE, pageCursorParams } from "@/lib/page-cursor";
import { currentMonthRange, resolveDateRange, type DateRange } from "@/lib/date-range";
import { isLookupCode, toQueryString } from "@/lib/utils";

export interface AuditFilters {
  table: string;
  action: string;
  recordId: string;
  from: string;
  to: string;
}

/** URL state of /admin/audit (shared by the server loader and the client `useQueryStates`). */
export const auditSearchParams = {
  table: parseAsString.withDefault(""),
  action: parseAsString.withDefault(""),
  recordId: parseAsString.withDefault(""),
  from: parseAsString.withDefault(""),
  to: parseAsString.withDefault(""),
  ...pageCursorParams,
};

export const loadAuditSearchParams = createLoader(auditSearchParams);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same normalisation on server and client, so the hydrated query key matches. */
export function normalizeAuditFilters(input: Partial<AuditFilters>): AuditFilters {
  const table = (input.table ?? "").trim();
  return {
    table: isLookupCode(table) ? table : "",
    action: /^[A-Za-z_]{1,60}$/.test(input.action ?? "") ? (input.action ?? "").toUpperCase() : "",
    recordId: UUID.test(input.recordId ?? "") ? (input.recordId ?? "") : "",
    from: ISO_DATE.test(input.from ?? "") ? (input.from ?? "") : "",
    to: ISO_DATE.test(input.to ?? "") ? (input.to ?? "") : "",
  };
}

/**
 * The filters the screen applies, from its URL values. No dates in the URL means the current
 * month (ANY_DATE on a side means no limit), except when the log is opened for one record:
 * then every date is shown, because a record's history is not limited to this month.
 * `month` is the default range ("" on both sides when there is none).
 */
export function resolveAuditFilters(input: Partial<AuditFilters>, now?: Date) {
  const base = normalizeAuditFilters({ ...input, from: "", to: "" });
  const defaults = !base.recordId;
  const range = resolveDateRange(input.from ?? "", input.to ?? "", { now, defaults });
  const month: DateRange = defaults ? currentMonthRange(now) : { from: "", to: "" };
  const filters: AuditFilters = { ...base, from: range.from, to: range.to };
  return { filters, month, isDefaultRange: range.isDefault };
}

/** One grid page of the audit log: the filters and the page's cursor (empty on the first page). */
export const auditKey = (filters: AuditFilters, cursor: string | null) =>
  ["audit", "list", filters, cursor ?? ""] as const;

export const auditPath = (filters: AuditFilters, cursor?: string | null) =>
  `/admin/audit${toQueryString({ ...filters, limit: GRID_PAGE_SIZE, cursor })}`;
