"use client";

import { Button } from "@/components/ui/button";

/** "Showing N … Load more" row under keyset-paginated lists. */
export function ListFooter({
  count,
  noun,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: {
  count: number;
  /** Singular noun, e.g. "donor". */
  noun: string;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
      <p className="text-sm text-muted" aria-live="polite">
        Showing <span className="tabular font-medium text-fg">{count}</span> {noun}
        {count === 1 ? "" : "s"}
        {hasNextPage ? "" : " — end of list"}
      </p>
      {hasNextPage ? (
        <Button variant="secondary" size="sm" onClick={onLoadMore} loading={isFetchingNextPage}>
          Load more
        </Button>
      ) : null}
    </div>
  );
}
