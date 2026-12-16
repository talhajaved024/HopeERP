import { useEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { NOTIFICATION_STREAM_EVENT, type NotificationList } from "@hope/shared";
import { bff, bffGet } from "@/lib/bff-client";
import { toQueryString } from "@/lib/utils";
import { browserViewPrefix } from "@/lib/view-as";

/**
 * The bell. Always the signed-in person's own notifications (`own`), also inside a view of
 * another user's portal. Inside a view an expired session is not refreshed from here (that
 * would act on the administrator's own session); the bell just waits for the next page load.
 */
const PAGE_SIZE = 20;
/** When the live stream is down, the list is re-read this often instead. */
const FALLBACK_POLL_MS = 60_000;
const STREAM_URL = "/bff/notifications/stream";
const RECONNECT_MAX_MS = 60_000;
/** Events arriving together (an import, a busy minute) cause one re-read, not one each. */
const COALESCE_MS = 750;

export const notificationKeys = {
  all: ["notifications"] as const,
  list: () => ["notifications", "list"] as const,
};

const ownInit = () => ({ own: true, skipAuthRefresh: browserViewPrefix() !== "" });

export function useNotifications(live: boolean) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(),
    queryFn: ({ pageParam, signal }) =>
      bffGet<NotificationList>(
        `/notifications${toQueryString({ limit: PAGE_SIZE, before: pageParam ?? "" })}`,
        signal,
        ownInit(),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // While the stream is live it says when something changed: no polling, and no re-read
    // every time the window regains focus (each one counts against the API's rate limit).
    // Roles that receive nothing (most staff) ask once per page load and never again.
    refetchInterval: (q) =>
      q.state.data?.pages[0]?.enabled === false || live ? false : FALLBACK_POLL_MS,
    refetchOnWindowFocus: (q) =>
      q.state.data?.pages[0]?.enabled === false || live ? false : "always",
    refetchOnReconnect: (q) => (q.state.data?.pages[0]?.enabled === false ? false : "always"),
  });
}

type Pages = InfiniteData<NotificationList, string | null>;

/** Applies a read mark to the cached pages at once; the server's answer follows. */
function markInCache(data: Pages | undefined, id: string | "all"): Pages | undefined {
  if (!data) return data;
  let marked = 0;
  const pages = data.pages.map((page) => ({
    ...page,
    data: page.data.map((n) => {
      if (n.read || (id !== "all" && n.id !== id)) return n;
      marked += 1;
      return { ...n, read: true };
    }),
  }));
  return {
    ...data,
    pages: pages.map((page) => ({
      ...page,
      unreadCount: id === "all" ? 0 : Math.max(0, page.unreadCount - marked),
    })),
  };
}

function useReadMutation(fn: (id: string) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: notificationKeys.list() });
      queryClient.setQueryData<Pages>(notificationKeys.list(), (data) => markInCache(data, id));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

export const useMarkRead = () =>
  useReadMutation((id) =>
    bff<void>(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST", ...ownInit() }),
  );
export const useMarkAllRead = () =>
  useReadMutation(() => bff<void>("/notifications/read-all", { method: "POST", ...ownInit() }));

/**
 * Keeps one Server-Sent Events stream open while `enabled`. Each event only says "something
 * new"; the list is then re-read through the normal, permission-checked endpoint. Returns
 * whether the stream is currently connected (the list polls while it is not).
 */
export function useNotificationStream(enabled: boolean): boolean {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const attempts = useRef(0);

  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let connectedBefore = false;
    const refresh = () => queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    const refreshSoon = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = undefined;
        void refresh();
      }, COALESCE_MS);
    };

    const open = () => {
      if (stopped) return;
      source = new EventSource(STREAM_URL);
      // "ready" also follows every reconnect: then catch up on anything missed meanwhile (the
      // first time, the list has only just been read).
      source.addEventListener("ready", () => {
        attempts.current = 0;
        setConnected(true);
        if (connectedBefore) refreshSoon();
        connectedBefore = true;
      });
      source.addEventListener(NOTIFICATION_STREAM_EVENT, refreshSoon);
      source.onerror = () => {
        setConnected(false);
        // CONNECTING: the browser retries by itself. CLOSED (e.g. 401 after the access cookie
        // expired): re-read the list — which refreshes the session — then reopen, backing off.
        if (source?.readyState !== EventSource.CLOSED) return;
        source.close();
        const delay = Math.min(RECONNECT_MAX_MS, 2_000 * 2 ** attempts.current);
        attempts.current += 1;
        timer = setTimeout(() => {
          void refresh().finally(open);
        }, delay);
      };
    };

    open();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(pending);
      source?.close();
      setConnected(false);
    };
  }, [enabled, queryClient]);

  return connected;
}
