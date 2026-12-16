"use client";

import { useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CursorPager } from "@/lib/use-cursor-pager";

const plural = (n: number, noun: string) => `${noun}${n === 1 ? "" : "s"}`;

/**
 * "Showing 21–40 donors · Previous · Next" under a paged data grid. Keyset pages have no total,
 * so there is no "page 3 of 12": counting would cost a full scan of the filtered rows.
 */
export function Pager({
  pager,
  count,
  pageSize,
  nextCursor,
  noun,
  loading = false,
}: {
  pager: CursorPager;
  /** Rows on this page. */
  count: number;
  pageSize: number;
  /** The `nextCursor` of the page shown (null on the last page). */
  nextCursor: string | null;
  /** Singular noun, e.g. "donor". */
  noun: string;
  /** A page is being fetched (Next/Previous was pressed, the old rows are still shown). */
  loading?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);

  // After changing page, bring the top of the grid back into view if it scrolled away.
  const go = (move: () => void) => {
    move();
    const grid = ref.current?.parentElement;
    if (grid && grid.getBoundingClientRect().top < 0) grid.scrollIntoView({ block: "start" });
  };

  const start = pager.pageIndex === null ? null : pager.pageIndex * pageSize + 1;
  const summary =
    count === 0
      ? `No ${noun}s on this page`
      : start === null
        ? `Showing ${count} ${plural(count, noun)}`
        : count === 1
          ? `Showing ${noun} ${start}`
          : `Showing ${start}–${start + count - 1} ${plural(count, noun)}`;
  const firstPageLink = pager.hasPrevious && pager.pageIndex === null;

  if (!pager.hasPrevious && !nextCursor && count === 0) return null;

  return (
    <nav
      ref={ref}
      aria-label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} pages`}
      className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3"
    >
      <p className="text-sm text-muted" aria-live="polite">
        <span className="tabular">{summary}</span>
        {nextCursor || count === 0 ? "" : " — end of list"}
      </p>
      {pager.hasPrevious || nextCursor ? (
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={!pager.hasPrevious || loading}
            onClick={() => go(pager.previous)}
          >
            <ChevronLeft aria-hidden="true" />
            {firstPageLink ? "First page" : "Previous"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!nextCursor || loading}
            loading={loading}
            onClick={() => nextCursor && go(() => pager.next(nextCursor))}
          >
            Next
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </nav>
  );
}
