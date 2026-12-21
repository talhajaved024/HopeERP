"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { AllocationCreate, Donation, Project } from "@hope/shared";
import {
  addMoney,
  createAllocation,
  fetchUnallocatedDonations,
  subtractMoney,
  unallocatedDonationsKey,
} from "@/features/allocations/api";
import { donationKeys } from "@/features/donations/api";
import { donorKeys } from "@/features/donors/api";
import { invalidateProjectCodes } from "@/features/projects/invalidate-project-codes";
import { projectKeys } from "@/features/projects/api";
import { mapListRows, type CachedList } from "@/lib/list-cache";

export function useUnallocatedDonations() {
  return useInfiniteQuery({
    queryKey: unallocatedDonationsKey,
    queryFn: ({ pageParam, signal }) => fetchUnallocatedDonations(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

/**
 * Optimistic allocation (docs/01-frontend.md §5): the donation's balance and the project's
 * funding bar move immediately; if the API refuses (for example a colleague allocated the same
 * donation first) both are rolled back. The database trigger remains the final authority.
 */
export function useAllocate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AllocationCreate) => createAllocation(body),
    onMutate: async (body) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: donationKeys.lists() }),
        queryClient.cancelQueries({ queryKey: projectKeys.lists() }),
      ]);
      const previousDonations =
        queryClient.getQueryData<CachedList<Donation>>(unallocatedDonationsKey);
      // Grid pages and "load more" batches of projects both live under lists().
      const previousProjects = queryClient.getQueriesData<CachedList<Project>>({
        queryKey: projectKeys.lists(),
      });

      queryClient.setQueryData<CachedList<Donation>>(unallocatedDonationsKey, (data) =>
        mapListRows(data, (donation) =>
          donation.id === body.donationId
            ? {
                ...donation,
                amountAllocated: addMoney(donation.amountAllocated, body.amount),
                amountUnallocated: subtractMoney(donation.amountUnallocated, body.amount),
              }
            : donation,
        ),
      );
      queryClient.setQueriesData<CachedList<Project>>({ queryKey: projectKeys.lists() }, (data) =>
        mapListRows(data, (project) =>
          project.id === body.projectId
            ? {
                ...project,
                allocated: addMoney(project.allocated, body.amount),
                fundingGap:
                  project.fundingGap === null
                    ? null
                    : subtractMoney(project.fundingGap, body.amount),
              }
            : project,
        ),
      );
      return { previousDonations, previousProjects };
    },
    onError: (_error, _body, context) => {
      if (!context) return;
      queryClient.setQueryData(unallocatedDonationsKey, context.previousDonations);
      for (const [key, data] of context.previousProjects) queryClient.setQueryData(key, data);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: donationKeys.all });
      void invalidateProjectCodes(queryClient);
      void queryClient.invalidateQueries({ queryKey: donorKeys.all });
    },
  });
}
