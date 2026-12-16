import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { PaymentListItem } from "@hope/shared";
import { normalizePaymentFilters, paymentKeys, paymentPaths } from "@/features/payments/api";
import { PaymentsView } from "@/features/payments/components/payments-view";
import { loadPaymentSearchParams } from "@/features/payments/search-params";
import { resolveDateRange } from "@/lib/date-range";
import { getQueryClient } from "@/lib/query-client";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { prefetchGridPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Payments" };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await loadPaymentSearchParams(searchParams);
  // Same default as the view: no dates in the URL means the current month.
  const range = resolveDateRange(params.from, params.to);
  const filters = normalizePaymentFilters({ method: params.method, from: range.from, to: range.to });

  const queryClient = getQueryClient();
  const cursor = params.after || null;
  await prefetchGridPage<PaymentListItem>(queryClient, paymentKeys.page(filters, cursor), paymentPaths.list(filters, cursor, GRID_PAGE_SIZE));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <PaymentsView />
    </HydrationBoundary>
  );
}
