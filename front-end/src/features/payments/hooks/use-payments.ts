"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { PaymentCreate, PaymentReverse, PaymentUpdate } from "@hope/shared";
import { donationKeys } from "@/features/donations/api";
import { donorKeys } from "@/features/donors/api";
import {
  correctPayment,
  fetchPayments,
  paymentKeys,
  recordPayment,
  reversePayment,
  type PaymentFilters,
} from "@/features/payments/api";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";

/** One page of the payments grid (`GRID_PAGE_SIZE` rows from `cursor`). */
export function usePaymentPage(filters: PaymentFilters, cursor: string | null) {
  return useQuery({
    queryKey: paymentKeys.page(filters, cursor),
    queryFn: ({ signal }) => fetchPayments(filters, cursor, signal, GRID_PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
}

/** A payment changes the donation's paid/remaining/status and the donor timeline. */
function invalidateMoney(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: paymentKeys.all }),
    queryClient.invalidateQueries({ queryKey: donationKeys.all }),
    queryClient.invalidateQueries({ queryKey: donorKeys.all }),
  ]);
}

/** Refetches payments, donations and donor timelines (e.g. after a stale-balance error). */
export function usePaymentListInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => void invalidateMoney(queryClient);
}

/** `idempotencyKey`: one per opened payment form (see `recordPayment`). */
export function useRecordPayment(idempotencyKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ donationId, body }: { donationId: string; body: PaymentCreate }) =>
      recordPayment(donationId, body, idempotencyKey),
    onSettled: () => void invalidateMoney(queryClient),
  });
}

export function useReversePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ paymentId, body }: { paymentId: string; body: PaymentReverse }) =>
      reversePayment(paymentId, body),
    onSettled: () => void invalidateMoney(queryClient),
  });
}

export function useCorrectPayment(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PaymentUpdate) => correctPayment(id, body),
    onSettled: () => void invalidateMoney(queryClient),
  });
}
