import { createLoader, parseAsString } from "nuqs/server";
import { reviewListQuerySchema } from "@hope/shared";
import { pageCursorParams } from "@/lib/page-cursor";
import type { ReviewFilters } from "./api";

export const reviewParams = {
  tab: parseAsString.withDefault("media"),
  project: parseAsString.withDefault(""),
  status: parseAsString.withDefault("pending"),
  ...pageCursorParams,
};
export const loadReview = createLoader(reviewParams);
export function filtersFor(params: { tab: string; project: string; status: string }): ReviewFilters {
  return {
    tab: params.tab === "families" ? "families" : "media",
    projectId: reviewListQuerySchema.shape.projectId.safeParse(params.project).data,
    status: reviewListQuerySchema.shape.status.safeParse(params.status).data ?? "pending",
  };
}
