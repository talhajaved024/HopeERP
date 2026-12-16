"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Check, Megaphone } from "lucide-react";
import type { DonorAnnouncement, DonorAnnouncementList } from "@hope/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { markAllAnnouncementsRead, markAnnouncementRead } from "@/features/donor-portal/api";

/** How many unread announcements the home page shows in full; the rest wait in the bell. */
const BANNER_MAX = 3;
const COUNT_CAP = 9;

/**
 * Read marks on top of what the server rendered: an announcement counts as read the moment its
 * button is pressed, and the page is then re-read so the bell and the home page agree.
 */
function useReadMarks(list: DonorAnnouncementList) {
  const router = useRouter();
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const isRead = (item: DonorAnnouncement) => item.read || marked.has(item.id);
  const unread = list.data.filter((item) => !isRead(item));

  const run = async (key: string, ids: string[], call: () => Promise<void>) => {
    setBusy(key);
    setFailed(false);
    try {
      await call();
      setMarked((current) => new Set([...current, ...ids]));
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  return {
    isRead,
    unread,
    busy,
    failed,
    markRead: (id: string) => run(id, [id], () => markAnnouncementRead(id)),
    markAllRead: () => run("all", unread.map((item) => item.id), markAllAnnouncementsRead),
  };
}

function Failed() {
  return (
    <p role="alert" className="text-xs font-medium text-danger">
      We couldn&apos;t save that. Please try again.
    </p>
  );
}

/** The text of an announcement: plain text, with the writer's line breaks. Never HTML. */
function Message({ children }: { children: string }) {
  return <p className="text-sm leading-6 break-words whitespace-pre-line">{children}</p>;
}

/**
 * The bell in the donor's header: every announcement the club is showing at the moment, with a
 * count of the ones this donor has not marked as read.
 */
export function AnnouncementBell({ list }: { list: DonorAnnouncementList }) {
  const { isRead, unread, busy, failed, markRead, markAllRead } = useReadMarks(list);
  const count = unread.length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={count > 0 ? `Announcements, ${count} unread` : "Announcements"}>
          <Bell aria-hidden="true" />
          {count > 0 ? (
            <span
              aria-hidden="true"
              className="tabular absolute end-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger-solid px-1 text-[10px] leading-none font-semibold text-white ring-2 ring-surface"
            >
              {count > COUNT_CAP ? `${COUNT_CAP}+` : count}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Announcements" className="flex max-h-[min(34rem,80dvh)] w-[min(26rem,calc(100vw-1.5rem))] flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Announcements</h2>
          {count > 0 ? (
            <Button variant="link" className="text-xs" loading={busy === "all"} disabled={busy !== null} onClick={() => void markAllRead()}>
              Mark all as read
            </Button>
          ) : null}
        </div>
        {failed ? (
          <div className="border-b border-border px-4 py-2">
            <Failed />
          </div>
        ) : null}
        {list.data.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No announcements at the moment.</p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
            {list.data.map((item) => {
              const read = isRead(item);
              return (
                <li key={item.id} className={cn("px-4 py-3", !read && "bg-muted/60")}>
                  <article>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h3 className="min-w-0 text-sm font-semibold break-words">{item.title}</h3>
                      {read ? null : <Badge tone="primary">New</Badge>}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">{formatDate(item.publishedAt)}</p>
                    <div className="mt-2">
                      <Message>{item.body}</Message>
                    </div>
                    {read ? null : (
                      <Button
                        variant="link"
                        className="mt-2 text-xs"
                        loading={busy === item.id}
                        disabled={busy !== null}
                        onClick={() => void markRead(item.id)}
                        aria-label={`Mark as read: ${item.title}`}
                      >
                        Mark as read
                      </Button>
                    )}
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * On the donor's home page: the announcements this donor has not read yet, in full, so news from
 * the club is the first thing seen after signing in. Renders nothing when everything is read.
 */
export function AnnouncementBanner({ list }: { list: DonorAnnouncementList }) {
  const { unread, busy, failed, markRead } = useReadMarks(list);
  if (unread.length === 0) return null;
  const shown = unread.slice(0, BANNER_MAX);
  const more = unread.length - shown.length;

  return (
    <section aria-labelledby="announcements-heading" className="mb-6">
      <h2 id="announcements-heading" className="mb-3 flex items-center gap-2 text-base font-semibold tracking-tight">
        <Megaphone className="size-4 text-primary-text" aria-hidden="true" />
        News from HOPE Club
      </h2>
      <ul className="flex flex-col gap-3">
        {shown.map((item) => (
          <li key={item.id}>
            <article className="tone-primary tone-soft rounded-card border p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <h3 className="min-w-0 text-base font-semibold break-words text-fg">{item.title}</h3>
                <p className="text-xs text-muted">{formatDate(item.publishedAt)}</p>
              </div>
              <div className="mt-2 text-fg">
                <Message>{item.body}</Message>
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                loading={busy === item.id}
                disabled={busy !== null}
                onClick={() => void markRead(item.id)}
                aria-label={`Got it: mark “${item.title}” as read`}
              >
                <Check aria-hidden="true" />
                Got it
              </Button>
            </article>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <p className="mt-2 text-sm text-muted">
          {more} more unread {more === 1 ? "announcement" : "announcements"}: open the bell at the top of the page.
        </p>
      ) : null}
      {failed ? (
        <div className="mt-2">
          <Failed />
        </div>
      ) : null}
    </section>
  );
}
