import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { Donation, Project } from "@hope/shared";
import { unallocatedDonationsKey, unallocatedDonationsPath } from "@/features/allocations/api";
import { AllocationsView } from "@/features/allocations/components/allocations-view";
import { normalizeProjectFilters, projectKeys, projectPaths } from "@/features/projects/api";
import { requireSession } from "@/lib/auth";
import { getQueryClient } from "@/lib/query-client";
import { can } from "@/lib/rbac";
import { prefetchFirstPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Allocations" };

export default async function AllocationsPage() {
  // Hides the screen only; the API re-checks `allocations:write` on every request.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "allocations:write")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");

  const filters = normalizeProjectFilters({});
  const queryClient = getQueryClient();
  await Promise.all([
    prefetchFirstPage<Donation>(queryClient, unallocatedDonationsKey, (cursor) => unallocatedDonationsPath(cursor)),
    prefetchFirstPage<Project>(queryClient, projectKeys.list(filters), (cursor) => projectPaths.list(filters, cursor)),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AllocationsView />
    </HydrationBoundary>
  );
}
