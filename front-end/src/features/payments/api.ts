import {
  type Paginated,
  type PaymentCreate,
  type PaymentListItem,
  type PaymentMethod,
  type PaymentResult,
  type PaymentUpdate,
  type PaymentReverse,
} from "@hope/shared";
import { bffGet, bffPatch, bffPost } from "@/lib/bff-client";
import { isLookupCode, toQueryString } from "@/lib/utils";

export const PAYMENTS_PAGE_SIZE = 50;

export interface PaymentFilters {
  method: PaymentMethod | "";
  from: string;
  to: string;
  donationId: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isPaymentMethod(value: string): value is PaymentMethod {
  return isLookupCode(value);
}

export function normalizePaymentFilters(
  input: Partial<Record<keyof PaymentFilters, string>>,
): PaymentFilters {
  const method = input.method ?? "";
  return {
    method: isPaymentMethod(method) ? method : "",
    from: ISO_DATE.test(input.from ?? "") ? (input.from ?? "") : "",
    to: ISO_DATE.test(input.to ?? "") ? (input.to ?? "") : "",
    donationId: input.donationId ?? "",
  };
}

export const paymentKeys = {
  all: ["payments"] as const,
  list: (filters: PaymentFilters) => ["payments", "list", filters] as const,
  /** One grid page: the filters and the page's cursor (empty on the first page). */
  page: (filters: PaymentFilters, cursor: string | null) =>
    ["payments", "list", filters, "page", cursor ?? ""] as const,
};

export const paymentPaths = {
  list: (filters: PaymentFilters, cursor?: string | null, limit: number = PAYMENTS_PAGE_SIZE) =>
    `/payments${toQueryString({ ...filters, limit, cursor })}`,
};

export const fetchPayments = (
  filters: PaymentFilters,
  cursor: string | null,
  signal?: AbortSignal,
  limit?: number,
) => bffGet<Paginated<PaymentListItem>>(paymentPaths.list(filters, cursor, limit), signal);

/**
 * `idempotencyKey` is generated once per opened payment form; resubmitting the same form reuses
 * it, so a double click or a retry after a timeout never records the payment twice.
 */
export const recordPayment = (donationId: string, body: PaymentCreate, idempotencyKey: string) =>
  bffPost<PaymentResult>(`/donations/${encodeURIComponent(donationId)}/payments`, body, { idempotencyKey });

export const reversePayment = (paymentId: string, body: PaymentReverse) =>
  bffPost<PaymentResult>(`/payments/${encodeURIComponent(paymentId)}/reverse`, body);

export const correctPayment = (id: string, body: PaymentUpdate) =>
  bffPatch<PaymentResult>(`/payments/${encodeURIComponent(id)}`, body);
