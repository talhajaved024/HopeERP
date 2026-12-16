import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AnomalyStatus,
  IpBlock,
  IpBlockCreate,
  Paginated,
  SecurityAnomaly,
  SecurityEvent,
} from "@hope/shared";
import { bffGet, bffPost } from "@/lib/bff-client";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { toQueryString } from "@/lib/utils";

/** The Anomalies screen (super admins: `security:manage`). Data refreshes on its own while open. */
const LIVE_MS = 30_000;

export interface AnomalyFilters {
  status: AnomalyStatus | "";
  kind: string;
}

export const securityKeys = {
  all: ["security"] as const,
  anomalies: (filters: AnomalyFilters, cursor: string | null) =>
    ["security", "anomalies", filters, cursor ?? ""] as const,
  events: (id: string) => ["security", "events", id] as const,
  blocks: () => ["security", "blocks"] as const,
};

/** One page of the anomalies grid (`GRID_PAGE_SIZE` rows from `cursor`); it refreshes itself while open. */
export function useAnomalyPage(filters: AnomalyFilters, cursor: string | null) {
  return useQuery({
    queryKey: securityKeys.anomalies(filters, cursor),
    queryFn: ({ signal }) =>
      bffGet<Paginated<SecurityAnomaly>>(
        `/security/anomalies${toQueryString({ status: filters.status, kind: filters.kind, limit: GRID_PAGE_SIZE, cursor: cursor ?? "" })}`,
        signal,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: LIVE_MS,
  });
}

export function useAnomalyEvents(id: string | null) {
  return useQuery({
    queryKey: securityKeys.events(id ?? ""),
    queryFn: ({ signal }) =>
      bffGet<{ data: SecurityEvent[] }>(`/security/anomalies/${id}/events`, signal),
    enabled: id !== null,
  });
}

export function useBlocks() {
  return useQuery({
    queryKey: securityKeys.blocks(),
    queryFn: ({ signal }) => bffGet<{ data: IpBlock[] }>("/security/blocks", signal),
    refetchInterval: LIVE_MS,
  });
}

function useSecurityMutation<Variables>(fn: (variables: Variables) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: securityKeys.all }),
  });
}

export const useResolveAnomaly = () =>
  useSecurityMutation((id: string) => bffPost(`/security/anomalies/${id}/resolve`));
export const useAddBlock = () =>
  useSecurityMutation((body: IpBlockCreate) => bffPost<{ id: string }>("/security/blocks", body));
export const useLiftBlock = () =>
  useSecurityMutation((id: string) => bffPost(`/security/blocks/${id}/lift`));
