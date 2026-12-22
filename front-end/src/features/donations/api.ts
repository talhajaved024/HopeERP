import {
  type Donation,
  type DonationCreate,
  type DonationDetail,
  type DonationUpdate,
  type Paginated,
  type PaymentStatus,
} from "@hope/shared";
import { bffGet, bffPatch, bffPost } from "@/lib/bff-client";
import { isLookupCode, toQueryString } from "@/lib/utils";

export const DONATIONS_PAGE_SIZE = 50;

export interface DonationFilters {
  status: PaymentStatus | "";
  from: string;
  to: string;
  donorId: string;
  campaignId: string;
  /** Exact Record No, digits only ("" = any). */
  recordNo: string;
  /** A code from the Source lookup ("" = any). */
  source: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isPaymentStatus(value: string): value is PaymentStatus {
  return isLookupCode(value);
}

/** Same normalisation on server and client, so the hydrated query key matches. */
export function normalizeDonationFilters(
  input: Partial<Record<keyof DonationFilters, string>>,
): DonationFilters {
  const status = input.status ?? "";
  return {
    status: isPaymentStatus(status) ? status : "",
    from: ISO_DATE.test(input.from ?? "") ? (input.from ?? "") : "",
    to: ISO_DATE.test(input.to ?? "") ? (input.to ?? "") : "",
    donorId: input.donorId ?? "",
    campaignId: input.campaignId ?? "",
    recordNo: /^\d{1,10}$/.test((input.recordNo ?? "").trim()) ? (input.recordNo ?? "").trim() : "",
    source: isLookupCode(input.source ?? "") ? (input.source ?? "") : "",
  };
}

export const donationKeys = {
  all: ["donations"] as const,
  lists: () => ["donations", "list"] as const,
  list: (filters: DonationFilters) => ["donations", "list", filters] as const,
  /** One grid page: the filters and the page's cursor (empty on the first page). */
  page: (filters: DonationFilters, cursor: string | null) =>
    ["donations", "list", filters, "page", cursor ?? ""] as const,
  outstanding: (donorId: string) => ["donations", "outstanding", donorId] as const,
  detail: (id: string) => ["donations", "detail", id] as const,
  proofs: (id: string) => ["donations", "proofs", id] as const,
};

export const donationPaths = {
  list: (filters: DonationFilters, cursor?: string | null, limit: number = DONATIONS_PAGE_SIZE) =>
    `/donations${toQueryString({ ...filters, limit, cursor })}`,
  detail: (id: string) => `/donations/${encodeURIComponent(id)}`,
};

export const fetchDonations = (
  filters: DonationFilters,
  cursor: string | null,
  signal?: AbortSignal,
  limit?: number,
) => bffGet<Paginated<Donation>>(donationPaths.list(filters, cursor, limit), signal);

/** A donor's donations that can still take a payment (first page, max 100). */
export async function fetchOutstandingDonations(
  donorId: string,
  signal?: AbortSignal,
): Promise<Donation[]> {
  const page = await bffGet<Paginated<Donation>>(
    donationPaths.list(normalizeDonationFilters({ donorId }), null, 100),
    signal,
  );
  return page.data.filter((d) => d.status === "pending" || d.status === "partially_paid");
}

export const fetchDonation = (id: string, signal?: AbortSignal) =>
  bffGet<DonationDetail>(donationPaths.detail(id), signal);

/**
 * `idempotencyKey` is generated once per opened form; resubmitting the same form reuses it,
 * so a retry after a timeout cannot create a second donation.
 */
export const createDonation = (body: DonationCreate, idempotencyKey: string) =>
  bffPost<Donation>("/donations", body, { idempotencyKey });

export const updateDonation = (id: string, body: DonationUpdate) =>
  bffPatch<Donation>(donationPaths.detail(id), body);
