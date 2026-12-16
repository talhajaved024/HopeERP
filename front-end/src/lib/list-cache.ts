import type { InfiniteData } from "@tanstack/react-query";
import type { Paginated } from "@hope/shared";

/**
 * A cached list is either one grid page (`Paginated`) or the batches of a "load more" list
 * (`InfiniteData`): both live under the same `…, "list"` key prefix, so an optimistic update that
 * walks every cached list must handle both shapes.
 */
export type CachedList<T> = Paginated<T> | InfiniteData<Paginated<T>>;

/** Applies `fn` to every row of a cached list, whatever its shape. */
export function mapListRows<T>(
  data: CachedList<T> | undefined,
  fn: (row: T) => T,
): CachedList<T> | undefined {
  if (!data) return data;
  if ("pages" in data)
    return { ...data, pages: data.pages.map((page) => ({ ...page, data: page.data.map(fn) })) };
  return { ...data, data: data.data.map(fn) };
}
