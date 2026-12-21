"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  BeneficiaryCreate,
  BeneficiaryUpdate,
  Project,
  ProjectCreate,
  ProjectStatus,
  ProjectUpdate,
} from "@hope/shared";
import {
  createBeneficiary,
  createProject,
  deleteBeneficiary,
  fetchBeneficiaries,
  fetchProject,
  fetchProjectAllocations,
  fetchProjects,
  projectKeys,
  updateBeneficiary,
  updateProject,
  type ProjectFilters,
} from "@/features/projects/api";
import { mapListRows, type CachedList } from "@/lib/list-cache";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";

/** Batches of 50 with "load more": for pick-lists and the board/map, which need every row. */
export function useProjectList(filters: ProjectFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: projectKeys.list(filters),
    enabled,
    queryFn: ({ pageParam, signal }) => fetchProjects(filters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });
}

/** One page of the projects table grid (`GRID_PAGE_SIZE` rows from `cursor`). */
export function useProjectPage(filters: ProjectFilters, cursor: string | null, enabled = true) {
  return useQuery({
    queryKey: projectKeys.page(filters, cursor),
    enabled,
    queryFn: ({ signal }) => fetchProjects(filters, cursor, signal, GRID_PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: projectKeys.detail(id),
    queryFn: ({ signal }) => fetchProject(id, signal),
  });
}

export function useCreateProject(idempotencyKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ProjectCreate) => createProject(body, idempotencyKey),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

export function useUpdateProject(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ProjectUpdate) => updateProject(id, body),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

/**
 * Board drag: the card moves immediately, the PATCH follows, and a refusal puts it back
 * (docs/01-frontend.md §5 — optimistic for status drags, always invalidate on settle).
 */
export function useMoveProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, completionReason }: { id: string; status: ProjectStatus; completionReason?: string }) =>
      updateProject(id, { status, ...(completionReason ? { completionReason } : {}) }),
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey: projectKeys.lists() });
      const previous = queryClient.getQueriesData<CachedList<Project>>({
        queryKey: projectKeys.lists(),
      });
      // Grid pages and the board's batches both live under lists().
      queryClient.setQueriesData<CachedList<Project>>({ queryKey: projectKeys.lists() }, (data) =>
        mapListRows(data, (project) => (project.id === id ? { ...project, status } : project)),
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      for (const [key, data] of context?.previous ?? []) queryClient.setQueryData(key, data);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

// ---------- Beneficiaries --------------------------------------------

export function useBeneficiaries(projectId: string) {
  return useQuery({
    queryKey: projectKeys.beneficiaries(projectId),
    queryFn: ({ signal }) => fetchBeneficiaries(projectId, signal),
  });
}

/** Families served is shown on the project itself, so every change refreshes both. */
function useBeneficiaryInvalidation(projectId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: projectKeys.beneficiaries(projectId) });
    void queryClient.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
  };
}

export function useCreateBeneficiary(projectId: string) {
  const invalidate = useBeneficiaryInvalidation(projectId);
  return useMutation({
    mutationFn: (body: BeneficiaryCreate) => createBeneficiary(projectId, body),
    onSettled: invalidate,
  });
}

export function useUpdateBeneficiary(projectId: string, beneficiaryId: string) {
  const invalidate = useBeneficiaryInvalidation(projectId);
  return useMutation({
    mutationFn: (body: BeneficiaryUpdate) => updateBeneficiary(projectId, beneficiaryId, body),
    onSettled: invalidate,
  });
}

export function useDeleteBeneficiary(projectId: string) {
  const invalidate = useBeneficiaryInvalidation(projectId);
  return useMutation({
    mutationFn: (beneficiaryId: string) => deleteBeneficiary(projectId, beneficiaryId),
    onSettled: invalidate,
  });
}

export function useProjectAllocations(projectId: string) {
  return useQuery({
    queryKey: projectKeys.allocations(projectId),
    queryFn: ({ signal }) => fetchProjectAllocations(projectId, signal),
  });
}
