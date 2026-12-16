import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { Donor } from "@hope/shared";
import { donorKeys, donorPaths, normalizeDonorFilters } from "@/features/donors/api";
import { DonorsView } from "@/features/donors/components/donors-view";
import { loadDonorSearchParams } from "@/features/donors/search-params";
import { getQueryClient } from "@/lib/query-client";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { prefetchGridPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Donors" };

export default async function DonorsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await loadDonorSearchParams(searchParams);
  const filters = normalizeDonorFilters({ search: params.q, country: params.country, city: params.city });

  // The page in the URL is rendered on the server; the client island continues from the same cache entry.
  const cursor = params.after || null;
  const queryClient = getQueryClient();
  await prefetchGridPage<Donor>(queryClient, donorKeys.page(filters, cursor), donorPaths.list(filters, cursor, GRID_PAGE_SIZE));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <DonorsView />
    </HydrationBoundary>
  );
}
