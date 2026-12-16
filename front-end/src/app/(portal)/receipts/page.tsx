import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { Receipt } from "@hope/shared";
import { normalizeReceiptFilters, receiptKeys, receiptPaths } from "@/features/receipts/api";
import { ReceiptsView } from "@/features/receipts/components/receipts-view";
import { loadReceiptSearchParams } from "@/features/receipts/search-params";
import { requireSession } from "@/lib/auth";
import { getQueryClient } from "@/lib/query-client";
import { can } from "@/lib/rbac";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { prefetchGridPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Receipts" };

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Hides the screen only; the API re-checks `receipts:issue` on every request.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "receipts:issue")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");

  const params = await loadReceiptSearchParams(searchParams);
  const filters = normalizeReceiptFilters({ status: params.status, donationId: params.donationId });

  const queryClient = getQueryClient();
  const cursor = params.after || null;
  await prefetchGridPage<Receipt>(queryClient, receiptKeys.page(filters, cursor), receiptPaths.list(filters, cursor, GRID_PAGE_SIZE));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ReceiptsView />
    </HydrationBoundary>
  );
}
