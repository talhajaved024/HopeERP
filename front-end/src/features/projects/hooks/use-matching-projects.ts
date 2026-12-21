"use client";

import { normalizeProjectFilters } from "../api";
import { useProjectList } from "./use-projects";

export function useMatchingProjects(
  title: string | null,
  type: string | null,
  currency: string,
  search = "",
) {
  const filters = normalizeProjectFilters({
    title: title ?? "",
    type: type ?? "",
    open: "true",
    search,
  });
  const query = useProjectList(filters, !!title);
  // Never offer the preceding search's rows. With no type filter the API can also
  // return historical projects of this name that still have a type.
  const matches =
    !title || query.isPlaceholderData
      ? []
      : (query.data?.pages.flatMap((page) =>
          page.data.filter((p) => p.currency === currency && (type !== null || !p.projectType)),
        ) ?? []);
  return { query, matches };
}
