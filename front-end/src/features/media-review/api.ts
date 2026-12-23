import type { Paginated, ProjectUpload, ReviewListQuery } from "@hope/shared";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { toQueryString } from "@/lib/utils";
import { bffGet } from "@/lib/bff-client";

export type ReviewTab = "media" | "families";
export type ReviewFilters = Pick<ReviewListQuery, "status" | "projectId"> & { tab: ReviewTab };
export const reviewKeys = {
  all: ["media-review"] as const,
  page: (filters: ReviewFilters, cursor: string | null) => ["media-review", "page", filters, cursor] as const,
  pending: (id: string) => ["media-review", "pending", id] as const,
};

export function reviewPath({ tab, status, projectId }: ReviewFilters, cursor: string | null, limit = GRID_PAGE_SIZE) {
  const base = tab === "media" ? "/project-uploads" : "/family-submissions";
  return base + toQueryString({ status, projectId, cursor, limit });
}

export function projectQueue(projectId: string, cursor: string | null, limit: number, signal?: AbortSignal) {
  const path = reviewPath({ tab: "media", status: "pending", projectId }, cursor, limit);
  return bffGet<Paginated<ProjectUpload>>(path, signal);
}

// The list is cursor-paged, with no total. Keep only the count and report hint on a project.
export async function pendingSummary(id: string, signal: AbortSignal) {
  let cursor: string | null = null;
  let count = 0;
  let after = false;
  do {
    const page = await projectQueue(id, cursor, 100, signal);
    count += page.data.length;
    after ||= page.data.some(item => item.kind === "image" && item.stage === "after");
    cursor = page.nextCursor;
  } while (cursor);
  return { count, after };
}
