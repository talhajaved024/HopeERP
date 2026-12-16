import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { redirect } from "next/navigation";
import type { SearchParams } from "nuqs/server";
import type { DonorLinkRequest } from "@hope/shared";
import { donorKeys, donorPaths } from "@/features/donors/api";
import { PortalRequestsView } from "@/features/donors/components/portal-requests-view";
import { loadRequestParams, requestStatus } from "@/features/donors/search-params";
import { requireSession } from "@/lib/auth";
import { getQueryClient } from "@/lib/query-client";
import { can } from "@/lib/rbac";
import { prefetchGridPage } from "@/lib/server/prefetch";

export const metadata = { title: "Portal requests" };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "donors:write") || (viewAs && !viewAs.canWrite))
    redirect(viewAs ? `/view-as/${viewAs.id}/donors` : "/dashboard");
  const params = await loadRequestParams(searchParams);
  const status = requestStatus(params.status);
  const cursor = params.after || null;
  const client = getQueryClient();
  await prefetchGridPage<DonorLinkRequest>(client, donorKeys.requestPage(status, cursor), donorPaths.requests(status, cursor));
  return <HydrationBoundary state={dehydrate(client)}><PortalRequestsView /></HydrationBoundary>;
}
