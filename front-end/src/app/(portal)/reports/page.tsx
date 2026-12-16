import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { Project } from "@hope/shared";
import { normalizeProjectFilters, projectKeys, projectPaths } from "@/features/projects/api";
import { ReportsView } from "@/features/reports/components/reports-view";
import { requireSession } from "@/lib/auth";
import { getQueryClient } from "@/lib/query-client";
import { can } from "@/lib/rbac";
import { prefetchFirstPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage() {
  // Hides the screen only; the API re-checks `reports:generate` on every request.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "reports:generate")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");

  const filters = normalizeProjectFilters({ status: "completed" });
  const queryClient = getQueryClient();
  await prefetchFirstPage<Project>(queryClient, projectKeys.list(filters), (cursor) => projectPaths.list(filters, cursor));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ReportsView />
    </HydrationBoundary>
  );
}
