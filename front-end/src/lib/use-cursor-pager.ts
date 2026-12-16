"use client";

import { useEffect, useState } from "react";

export interface CursorPager {
  /** Cursor of the page to load: null for the first page. */
  cursor: string | null;
  /** Zero-based page number, or null when the page was opened from a link (its number is unknown). */
  pageIndex: number | null;
  hasPrevious: boolean;
  /** Goes to the page after this one; pass the `nextCursor` the current page returned. */
  next: (nextCursor: string) => void;
  /** Back one page; from a page opened by link, back to the first page. */
  previous: () => void;
}

/**
 * Previous / Next over keyset pages. The API only hands out "next" cursors, so the cursors of
 * the pages already visited are kept here, which is what makes Previous possible without any
 * extra API support. The current cursor itself lives in the URL (`urlCursor`), so a reload or a
 * shared link opens the same page.
 *
 * A cursor belongs to the filters it was reached with: when `filtersKey` changes, the grid goes
 * back to the first page by itself, so no filter control has to remember to reset it.
 */
export function useCursorPager(
  filtersKey: string,
  urlCursor: string,
  setUrlCursor: (cursor: string | null) => void,
): CursorPager {
  // The filters the current trail of pages belongs to, and the cursors of the pages before this one.
  const [trail, setTrail] = useState<{ key: string; stack: string[] }>({
    key: filtersKey,
    stack: [],
  });
  const current = trail.key === filtersKey;
  const cursor = current && urlCursor ? urlCursor : null;
  const stack = current ? trail.stack : [];

  // Filters changed: the old position no longer applies. Drop it from the URL too, so a reload
  // does not apply it to the new filters.
  useEffect(() => {
    if (!current && urlCursor) setUrlCursor(null);
  }, [current, urlCursor, setUrlCursor]);

  return {
    cursor,
    pageIndex: cursor === null ? 0 : stack.length > 0 ? stack.length : null,
    hasPrevious: cursor !== null,
    next: (nextCursor) => {
      setTrail({ key: filtersKey, stack: [...stack, cursor ?? ""] });
      setUrlCursor(nextCursor);
    },
    previous: () => {
      const before = stack.at(-1);
      setTrail({ key: filtersKey, stack: stack.slice(0, -1) });
      setUrlCursor(before ? before : null);
    },
  };
}
