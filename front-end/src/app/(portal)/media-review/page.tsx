import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { redirect } from "next/navigation";
import type { SearchParams } from "nuqs/server";
import type { FamilySubmission, ProjectUpload } from "@hope/shared";
import { requireSession } from "@/lib/auth";
import { getQueryClient } from "@/lib/query-client";
import { can } from "@/lib/rbac";
import { prefetchGridPage } from "@/lib/server/prefetch";
import { withViewPrefix } from "@/lib/view-as";
import { reviewKeys, reviewPath } from "@/features/media-review/api";
import { filtersFor, loadReview } from "@/features/media-review/search-params";
import { ReviewView } from "@/features/media-review/review-view";

export const metadata = { title: "Review" };

export default async function ReviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "media:review")) redirect(withViewPrefix("/dashboard", viewAs?.id));
  const params = await loadReview(searchParams);
  const filters = filtersFor(params);
  const cursor = params.after || null;
  const client = getQueryClient();
  await prefetchGridPage<ProjectUpload | FamilySubmission>(
    client, reviewKeys.page(filters, cursor), reviewPath(filters, cursor),
  );
  return <HydrationBoundary state={dehydrate(client)}><ReviewView /></HydrationBoundary>;
}
