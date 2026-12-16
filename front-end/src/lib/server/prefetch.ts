import "server-only";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { Paginated } from "@hope/shared";
import { apiFetch } from "@/lib/api-client";

/**
 * Prefetches the first page of a keyset-paginated list into `queryClient`, under the same key
 * the client island's `useInfiniteQuery` uses, so it hydrates without a second request.
 * Failures are swallowed by TanStack (the client retries and renders the error state).
 */
export function prefetchFirstPage<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  pathFor: (cursor: string | null) => string,
): Promise<void> {
  return queryClient.prefetchInfiniteQuery<
    Paginated<T>,
    Error,
    Paginated<T>,
    QueryKey,
    string | null
  >({
    queryKey,
    queryFn: ({ pageParam }) => apiFetch<Paginated<T>>(pathFor(pageParam)),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    pages: 1,
  });
}

/**
 * Prefetches one page of a data grid (`GRID_PAGE_SIZE` rows at the URL's cursor) under the key
 * the grid's `useQuery` uses, so the page the browser shows is the one rendered on the server.
 */
export function prefetchGridPage<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  path: string,
): Promise<void> {
  return queryClient.prefetchQuery({ queryKey, queryFn: () => apiFetch<Paginated<T>>(path) });
}
