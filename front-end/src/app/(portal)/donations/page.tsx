import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { Donation } from "@hope/shared";
import { donationKeys, donationPaths, normalizeDonationFilters } from "@/features/donations/api";
import { DonationsView } from "@/features/donations/components/donations-view";
import { loadDonationSearchParams } from "@/features/donations/search-params";
import { resolveDateRange } from "@/lib/date-range";
import { getQueryClient } from "@/lib/query-client";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { prefetchGridPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Donations" };

export default async function DonationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await loadDonationSearchParams(searchParams);
  // Same default as the view: no dates in the URL means the current month.
  const range = resolveDateRange(params.from, params.to);
  // A Record No is looked up across all dates: the month default would hide older records.
  const byNumber = /^\d{1,10}$/.test(params.no.trim());
  const filters = normalizeDonationFilters({
    status: params.status,
    from: byNumber ? "" : range.from,
    to: byNumber ? "" : range.to,
    recordNo: params.no,
    source: params.source,
  });

  const queryClient = getQueryClient();
  const cursor = params.after || null;
  await prefetchGridPage<Donation>(queryClient, donationKeys.page(filters, cursor), donationPaths.list(filters, cursor, GRID_PAGE_SIZE));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <DonationsView />
    </HydrationBoundary>
  );
}
