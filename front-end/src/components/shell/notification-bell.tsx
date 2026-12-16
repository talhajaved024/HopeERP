"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import { Bell, CheckCheck, ExternalLink } from "lucide-react";
import type { NotificationItem } from "@hope/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NotificationListSkeleton } from "@/components/ui/skeleton";
import { TONE_ICON } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { Tooltip } from "@/components/ui/tooltip";
import { usePortalNavigate } from "@/components/shell/portal-link";
import { SessionContext } from "@/components/shell/session-context";
import { useMarkAllRead, useMarkRead, useNotifications, useNotificationStream } from "@/features/notifications/api";
import { formatMoney, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const BADGE_CAP = 99;
/** Relative times ("5 min ago") are re-rendered this often while the panel is open. */
const CLOCK_MS = 30_000;
/**
 * While anything is unread, the bell rings this often (and at once when a new one arrives): a
 * one-second swing, then two seconds still. Never while the panel is open, the tab is hidden, or
 * the user asked for reduced motion.
 */
export const RING_EVERY_MS = 3_000;

/**
 * The notification bell in the top bar. Hidden for roles that receive no notifications. The
 * list is the signed-in person's own (also inside a view of another user's portal, where
 * records open in a new tab, outside the view).
 */
export function NotificationBell() {
  const viewing = Boolean(use(SessionContext)?.viewAs);
  const [open, setOpen] = useState(false);
  const [stream, setStream] = useState(false);
  const query = useNotifications(stream);
  const enabled = query.data?.pages[0]?.enabled ?? false;
  const live = useNotificationStream(enabled);
  // The list polls only while the live stream is down (set during render: no effect needed).
  if (live !== stream) setStream(live);

  const items = useMemo(() => query.data?.pages.flatMap((p) => p.data) ?? [], [query.data]);
  const unread = query.data?.pages[0]?.unreadCount ?? 0;
  useDangerToasts(items);
  const ring = useRing(unread, enabled && !open);

  if (!enabled) return null;
  const count = unread > BADGE_CAP ? `${BADGE_CAP}+` : String(unread);
  const label = unread > 0 ? `Notifications, ${unread > BADGE_CAP ? `more than ${BADGE_CAP}` : unread} unread` : "Notifications";

  return (
    <>
      {/* Announced politely when the number changes, not on every render. */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {unread > 0 ? `${count} unread notifications` : ""}
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip label="Notifications">
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" className="relative" aria-label={label}>
              {/* A new key restarts the one-second swing; reduced motion keeps it still. */}
              <Bell
                key={`bell-${ring}`}
                data-ringing={ring > 0 && unread > 0 ? "" : undefined}
                className={cn("size-[18px] origin-top", ring > 0 && unread > 0 && "motion-safe:animate-bell-ring")}
                aria-hidden="true"
              />
              {unread > 0 ? (
                <span
                  key={`badge-${ring}`}
                  aria-hidden="true"
                  // A compact 14 px count in the button's corner: it overlaps only the tip of the
                  // 18 px bell, which stays fully recognisable (the old 18 px badge hid a third of it).
                  className={cn(
                    "absolute end-1 top-1 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-danger-solid px-[3px] text-[9px] leading-none font-semibold tabular-nums text-white ring-[1.5px] ring-surface",
                    ring > 0 && "motion-safe:animate-badge-pulse",
                  )}
                >
                  {count}
                </span>
              ) : null}
            </Button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent align="end" className="w-[min(26rem,calc(100vw-1.5rem))] p-0">
          <NotificationPanel
            items={items}
            unread={unread}
            viewing={viewing}
            loading={query.isPending}
            failed={query.isError && items.length === 0}
            hasMore={query.hasNextPage}
            loadingMore={query.isFetchingNextPage}
            onMore={() => void query.fetchNextPage()}
            onDone={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>
    </>
  );
}

/**
 * A counter that goes up each time the bell should ring: every RING_EVERY_MS while something is
 * unread (not while the panel is open or the tab is hidden), and at once when the unread count
 * rises. The count only drives a decorative animation; screen readers get the live count.
 */
function useRing(unread: number, active: boolean): number {
  const [ring, setRing] = useState(0);
  const [seen, setSeen] = useState(unread);
  // Set during render (no effect needed): a rise in unread rings straight away.
  if (unread !== seen) {
    setSeen(unread);
    if (unread > seen && active) setRing((r) => r + 1);
  }
  useEffect(() => {
    if (!active || unread === 0) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setRing((r) => r + 1);
    }, RING_EVERY_MS);
    return () => clearInterval(timer);
  }, [active, unread]);
  return ring;
}

/** Security anomalies (danger tone) that arrive while the portal is open also pop up. */
function useDangerToasts(items: readonly NotificationItem[]) {
  const newest = useRef<number | null>(null);
  useEffect(() => {
    if (items.length === 0) return;
    const top = Math.max(...items.map((n) => Number(n.id)));
    const previous = newest.current;
    newest.current = Math.max(previous ?? 0, top);
    // The first load only sets the mark: nothing already waiting pops up.
    if (previous === null) return;
    for (const n of items) {
      if (Number(n.id) > previous && n.tone === "danger" && !n.read) {
        toast.error(n.label, { description: [n.subject, n.detail].filter(Boolean).join(" — ") });
      }
    }
  }, [items]);
}

function NotificationPanel({
  items,
  unread,
  viewing,
  loading,
  failed,
  hasMore,
  loadingMore,
  onMore,
  onDone,
}: {
  items: readonly NotificationItem[];
  unread: number;
  viewing: boolean;
  loading: boolean;
  failed: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onDone: () => void;
}) {
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const navigate = usePortalNavigate();
  const now = useNow(CLOCK_MS);

  const openItem = (n: NotificationItem) => {
    if (!n.read) markRead.mutate(n.id);
    if (!n.href) return;
    onDone();
    // Inside a view the bell is the administrator's own: open records outside the view.
    if (viewing) window.open(n.href, "_blank", "noopener");
    else navigate(n.href);
  };

  return (
    <div className="flex max-h-[min(75vh,36rem)] flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">Notifications</h2>
        <Button
          variant="ghost"
          size="sm"
          disabled={unread === 0 || markAll.isPending}
          onClick={() => markAll.mutate("all")}
        >
          <CheckCheck aria-hidden="true" />
          Mark all read
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {loading ? (
          <NotificationListSkeleton rows={5} />
        ) : failed ? (
          <p className="px-4 py-8 text-center text-sm text-muted">Notifications could not be loaded. They will retry on their own.</p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <Bell className="size-6 text-muted" aria-hidden="true" />
            <p className="text-sm font-medium">You&apos;re all caught up</p>
            <p className="text-xs text-muted">New donors, donations, payments and projects will appear here.</p>
          </div>
        ) : (
          <>
            <ul aria-label="Notifications" className="divide-y divide-border">
              {items.map((n) => (
                <li key={n.id}>
                  <NotificationRow item={n} now={now} viewing={viewing} onOpen={() => openItem(n)} />
                </li>
              ))}
            </ul>
            {/* Older notifications being fetched take the shape of the rows they become. */}
            {loadingMore ? (
              <div className="border-t border-border">
                <NotificationListSkeleton rows={3} />
              </div>
            ) : null}
          </>
        )}
      </div>

      {hasMore ? (
        <div className="border-t border-border p-2">
          <Button variant="ghost" size="sm" className="w-full" disabled={loadingMore} onClick={onMore}>
            {loadingMore ? "Loading…" : "Show older"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function NotificationRow({ item: n, now, viewing, onOpen }: { item: NotificationItem; now: number; viewing: boolean; onOpen: () => void }) {
  const Icon = TONE_ICON[n.tone];
  const amount = n.amount && n.currency ? formatMoney(n.amount, n.currency) : null;
  const byline = [n.detail, n.actorName ? `by ${n.actorName}` : null].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex w-full items-start gap-3 px-4 py-3 text-start transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
        !n.read && "bg-[color-mix(in_oklab,var(--primary)_6%,transparent)]",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary-solid")}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <Badge tone={n.tone}>
            <Icon aria-hidden="true" />
            {n.label}
          </Badge>
          <time dateTime={n.createdAt} className="shrink-0 text-xs text-muted">
            {formatRelativeTime(n.createdAt, now)}
          </time>
        </span>
        {n.subject || amount ? (
          <span className="mt-1 block truncate text-sm font-medium">
            {[n.subject, amount].filter(Boolean).join(" — ")}
          </span>
        ) : null}
        {byline ? <span className="mt-0.5 block truncate text-xs text-muted">{byline}</span> : null}
      </span>
      {viewing && n.href ? (
        <>
          <ExternalLink className="mt-1 size-3.5 shrink-0 text-muted" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </>
      ) : null}
      {n.read ? null : <span className="sr-only">Unread.</span>}
    </button>
  );
}

/** The current time, updated every `ms` (one clock for the whole list). */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}
