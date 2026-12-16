import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import type { DonorLinkRequestListQuery, DonorLinkRequest, DonorPortalAccess, Donor, DonorCreate, DonorTimeline, DonorUpdate, Paginated } from "@hope/shared";
import { bffDelete, bffGet, bffPatch, bffPost } from "@/lib/bff-client";
import { toQueryString } from "@/lib/utils";

export const DONORS_PAGE_SIZE = 50;
export const SEARCH_DEBOUNCE_MS = 250;

export interface DonorFilters {
  search: string;
  country: string;
  city: string;
}

/** Same normalisation on server and client, so the hydrated query key matches. */
export function normalizeDonorFilters(input: Partial<DonorFilters>): DonorFilters {
  const country = (input.country ?? "").trim().toUpperCase();
  return {
    search: (input.search ?? "").trim().slice(0, 100),
    country: /^[A-Z]{2}$/.test(country) ? country : "",
    city: (input.city ?? "").trim().slice(0, 120),
  };
}

export const donorKeys = {
  access: (id: string) => ["donors", "access", id] as const,
  requests: () => ["donors", "requests"] as const,
  requestPage: (status: DonorLinkRequestListQuery["status"], cursor: string | null) =>
    [...donorKeys.requests(), status, cursor] as const,
  all: ["donors"] as const,
  lists: () => ["donors", "list"] as const,
  list: (filters: DonorFilters) => ["donors", "list", filters] as const,
  /** One grid page: the filters and the page's cursor (empty on the first page). */
  page: (filters: DonorFilters, cursor: string | null) =>
    ["donors", "list", filters, "page", cursor ?? ""] as const,
  search: (search: string) => ["donors", "search", search] as const,
  detail: (id: string) => ["donors", "detail", id] as const,
  timeline: (id: string) => ["donors", "timeline", id] as const,
};

/** API paths — shared by the server prefetch (`apiFetch`) and the browser (`/bff`). */
export const donorPaths = {
  access: (id: string) => `/donors/${encodeURIComponent(id)}/portal-access`,
  requests: (status: DonorLinkRequestListQuery["status"], cursor: string | null) =>
    `/donor-link-requests${toQueryString({ status, cursor, limit: GRID_PAGE_SIZE })}`,
  list: (filters: DonorFilters, cursor?: string | null, limit: number = DONORS_PAGE_SIZE) =>
    `/donors${toQueryString({ ...filters, limit, cursor })}`,
  detail: (id: string) => `/donors/${encodeURIComponent(id)}`,
  timeline: (id: string) => `/donors/${encodeURIComponent(id)}/timeline`,
};

export const fetchDonors = (
  filters: DonorFilters,
  cursor: string | null,
  signal?: AbortSignal,
  limit?: number,
) => bffGet<Paginated<Donor>>(donorPaths.list(filters, cursor, limit), signal);

export const searchDonors = (search: string, signal?: AbortSignal) =>
  bffGet<Paginated<Donor>>(donorPaths.list(normalizeDonorFilters({ search }), null, 10), signal);

export const fetchDonor = (id: string, signal?: AbortSignal) =>
  bffGet<Donor>(donorPaths.detail(id), signal);

export const fetchDonorTimeline = (id: string, signal?: AbortSignal) =>
  bffGet<DonorTimeline>(donorPaths.timeline(id), signal);

export const createDonor = (body: DonorCreate) => bffPost<Donor>("/donors", body);

export const updateDonor = (id: string, body: DonorUpdate) =>
  bffPatch<Donor>(donorPaths.detail(id), body);

export const deleteDonor = (id: string) => bffDelete(donorPaths.detail(id));

export const fetchAccess = (id: string, signal?: AbortSignal) =>
  bffGet<DonorPortalAccess>(donorPaths.access(id), signal);

export const requestPageOptions = (status: DonorLinkRequestListQuery["status"], cursor: string | null) => ({
  queryKey: donorKeys.requestPage(status, cursor),
  queryFn: ({ signal }: { signal: AbortSignal }) => bffGet<Paginated<DonorLinkRequest>>(donorPaths.requests(status, cursor), signal),
});
