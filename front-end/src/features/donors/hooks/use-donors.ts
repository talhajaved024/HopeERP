"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DonorCreate, DonorUpdate } from "@hope/shared";
import {
  createDonor,
  deleteDonor,
  donorKeys,
  fetchDonor,
  fetchDonors,
  fetchDonorTimeline,
  searchDonors,
  updateDonor,
  type DonorFilters,
} from "@/features/donors/api";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";

/** One page of the donors grid (`GRID_PAGE_SIZE` rows from `cursor`). */
export function useDonorPage(filters: DonorFilters, cursor: string | null) {
  return useQuery({
    queryKey: donorKeys.page(filters, cursor),
    queryFn: ({ signal }) => fetchDonors(filters, cursor, signal, GRID_PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
}

/** Small result set for comboboxes; `search` should already be debounced. */
export function useDonorSearch(search: string, enabled = true) {
  return useQuery({
    queryKey: donorKeys.search(search),
    queryFn: ({ signal }) => searchDonors(search, signal),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useDonor(id: string) {
  return useQuery({
    queryKey: donorKeys.detail(id),
    queryFn: ({ signal }) => fetchDonor(id, signal),
  });
}

export function useDonorTimeline(id: string) {
  return useQuery({
    queryKey: donorKeys.timeline(id),
    queryFn: ({ signal }) => fetchDonorTimeline(id, signal),
  });
}

export function useCreateDonor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: DonorCreate) => createDonor(body),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: donorKeys.all }),
  });
}

export function useUpdateDonor(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: DonorUpdate) => updateDonor(id, body),
    onSuccess: (donor) => queryClient.setQueryData(donorKeys.detail(id), donor),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: donorKeys.all }),
  });
}

export function useDeleteDonor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteDonor(id),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: donorKeys.lists() }),
  });
}
