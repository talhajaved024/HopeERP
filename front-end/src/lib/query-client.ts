import { QueryClient, defaultShouldDehydrateQuery, isServer } from "@tanstack/react-query";
import { isApiError } from "@/lib/problem";

/** A rate-limited read is retried after the wait the API asked for (at most this long). */
const MAX_RATE_LIMIT_WAIT_MS = 30_000;

export function shouldRetry(failureCount: number, error: unknown): boolean {
  // "Too many requests" passes by itself: wait as asked and try again, quietly.
  if (isApiError(error) && error.status === 429) return failureCount < 3;
  // Never retry other client errors (4xx): they will not fix themselves.
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

export function retryDelay(failureCount: number, error: unknown): number {
  if (isApiError(error) && error.status === 429) {
    const asked = (error.retryAfter ?? 5) * 1000;
    // A little jitter, so tabs that were limited together do not return together.
    return Math.min(MAX_RATE_LIMIT_WAIT_MS, asked + Math.floor(Math.random() * 1000));
  }
  return Math.min(1000 * 2 ** failureCount, 30_000);
}

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Data is never reused as current: every screen that opens, every return to the tab and
        // every reconnect asks the API (and so the database) again. What is already on screen
        // stays visible while the fresh answer loads.
        staleTime: 0,
        // Browser: forget a screen's data 5 minutes after it is closed. Server: never schedule
        // that timer (TanStack's own server default). The server makes one client per request,
        // and a 5-minute timer per prefetched query kept every request's client and data in
        // memory for 5 minutes after the page was sent — the portal ran out of memory under load.
        gcTime: isServer ? Infinity : 5 * 60_000,
        retry: shouldRetry,
        retryDelay,
        refetchOnMount: "always",
        refetchOnWindowFocus: "always",
        refetchOnReconnect: "always",
      },
      mutations: { retry: false },
      dehydrate: {
        shouldDehydrateQuery: (query) => defaultShouldDehydrateQuery(query),
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

/** One client per request on the server, one per tab in the browser. */
export function getQueryClient(): QueryClient {
  if (isServer) return makeQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}
