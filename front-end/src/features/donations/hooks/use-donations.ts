"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { DonationCreate } from "@hope/shared";
import { campaignKeys, fetchCampaigns } from "@/features/campaigns/api";
import {
  createDonation,
  donationKeys,
  fetchDonation,
  fetchDonations,
  fetchOutstandingDonations,
  type DonationFilters,
} from "@/features/donations/api";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { donorKeys } from "@/features/donors/api";
import { invalidateProjectCodes } from "@/features/projects/invalidate-project-codes";
import { paymentKeys } from "@/features/payments/api";

/** Batches of 50 with "load more": for pick-lists and the board/map, which need every row. */
export function useDonationList(filters: DonationFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: donationKeys.list(filters),
    queryFn: ({ pageParam, signal }) => fetchDonations(filters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // A previous donor's rows must never be selectable while the next donor loads.
    enabled,
  });
}

/** One page of the donations grid (`GRID_PAGE_SIZE` rows from `cursor`). */
export function useDonationPage(filters: DonationFilters, cursor: string | null) {
  return useQuery({
    queryKey: donationKeys.page(filters, cursor),
    queryFn: ({ signal }) => fetchDonations(filters, cursor, signal, GRID_PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
}

export function useDonation(id: string) {
  return useQuery({
    queryKey: donationKeys.detail(id),
    queryFn: ({ signal }) => fetchDonation(id, signal),
  });
}

export function useOutstandingDonations(donorId: string | null) {
  return useQuery({
    queryKey: donationKeys.outstanding(donorId ?? ""),
    queryFn: ({ signal }) => fetchOutstandingDonations(donorId ?? "", signal),
    enabled: donorId !== null,
    staleTime: 0,
  });
}

export function useCampaigns(enabled = true) {
  return useQuery({
    queryKey: campaignKeys.all,
    queryFn: ({ signal }) => fetchCampaigns(signal),
    enabled,
  });
}

export function useCreateDonation(idempotencyKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: DonationCreate) => createDonation(body, idempotencyKey),
    // Not awaited: the form closes immediately while lists refresh in the background.
    onSettled: (_result, _error, body) =>
      void Promise.all([
        body.projectId && invalidateProjectCodes(queryClient),
        queryClient.invalidateQueries({ queryKey: donationKeys.all }),
        queryClient.invalidateQueries({ queryKey: paymentKeys.all }),
        queryClient.invalidateQueries({ queryKey: donorKeys.all }),
      ]),
  });
}
