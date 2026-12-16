import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { AdminUser } from "@hope/shared";
import { normalizeUserFilters, userKeys, userPaths } from "@/features/users/api";
import { UsersView } from "@/features/users/components/users-view";
import { loadUserSearchParams } from "@/features/users/search-params";
import { requireSession } from "@/lib/auth";
import { getQueryClient } from "@/lib/query-client";
import { can } from "@/lib/rbac";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { prefetchGridPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Users" };

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // The page never renders without `users:manage` (the API enforces it again on every call).
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "users:manage")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");

  const params = await loadUserSearchParams(searchParams);
  const filters = normalizeUserFilters({ search: params.q, role: params.role, status: params.status });

  const queryClient = getQueryClient();
  const cursor = params.after || null;
  await prefetchGridPage<AdminUser>(queryClient, userKeys.page(filters, cursor), userPaths.list(filters, cursor, GRID_PAGE_SIZE));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <UsersView />
    </HydrationBoundary>
  );
}
