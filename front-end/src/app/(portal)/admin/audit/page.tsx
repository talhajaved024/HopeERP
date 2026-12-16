import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { AuditEntry } from "@hope/shared";
import { auditKey, auditPath, loadAuditSearchParams, resolveAuditFilters } from "@/features/audit/api";
import { AuditView } from "@/features/audit/components/audit-view";
import { requireSession } from "@/lib/auth";
import { getQueryClient } from "@/lib/query-client";
import { can } from "@/lib/rbac";
import { prefetchGridPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Hides the screen only; the API re-checks `audit:read` on every request.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "audit:read")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");

  const params = await loadAuditSearchParams(searchParams);
  // Same default as the view: no dates in the URL means the current month.
  const { filters } = resolveAuditFilters(params);
  const cursor = params.after || null;
  const queryClient = getQueryClient();
  await prefetchGridPage<AuditEntry>(queryClient, auditKey(filters, cursor), auditPath(filters, cursor));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AuditView />
    </HydrationBoundary>
  );
}
