import type {
  VendorListQuery,
  Vendor,
  VendorUpdate,
  VendorCreate,
  VendorRef,
  Paginated,
  VendorListItem,
} from "@hope/shared";
import { bffGet, bffPost, bffPatch } from "@/lib/bff-client";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { toQueryString } from "@/lib/utils";

type Filters = Pick<VendorListQuery, "search" | "active">;
export const vendorKeys = {
  all: ["vendors"] as const,
  lists: () => ["vendors", "list"] as const,
  list: (filters: Filters) => [...vendorKeys.lists(), filters] as const,
  page: (filters: Filters, cursor: string | null) =>
    [...vendorKeys.list(filters), "page", cursor ?? ""] as const,
  access: (id: string) => ["vendors", "access", id] as const,
  details: () => ["vendors", "detail"] as const,
  detail: (id: string) => [...vendorKeys.details(), id] as const,
  options: ["vendors", "options"] as const,
};
export const vendorListPath = (filters: Filters, cursor: string | null) =>
  "/vendors" + toQueryString({ ...filters, cursor, limit: GRID_PAGE_SIZE });
export const fetchVendors = (filters: Filters, cursor: string | null, signal: AbortSignal) =>
  bffGet<Paginated<VendorListItem>>(vendorListPath(filters, cursor), signal);
export const fetchVendor = (id: string, signal: AbortSignal) =>
  bffGet<Vendor>("/vendors/" + id, signal);
export const createVendor = (body: VendorCreate, idempotencyKey: string) =>
  bffPost<Vendor>("/vendors", body, { idempotencyKey });
export const updateVendor = (id: string, body: VendorUpdate) =>
  bffPatch<Vendor>("/vendors/" + id, body);
export const fetchVendorOptions = (signal: AbortSignal) =>
  bffGet<{ data: VendorRef[] }>("/vendors/options", signal);
