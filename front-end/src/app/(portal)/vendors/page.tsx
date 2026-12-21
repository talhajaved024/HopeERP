import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { VendorListItem } from "@hope/shared";
import { getQueryClient } from "@/lib/query-client";
import { prefetchGridPage } from "@/lib/server/prefetch";
import { vendorKeys, vendorListPath } from "@/features/vendors/api";
import { loadVendorParams } from "@/features/vendors/search-params";
import { VendorsView } from "@/features/vendors/components/vendors-view";
import { requireVendorAccess } from "./access";

export const metadata: Metadata = { title: "Vendors" };

export default async function VendorsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireVendorAccess();
  const { active, after } = await loadVendorParams(searchParams);
  const filters = { active: active ?? undefined };
  const client = getQueryClient();
  await prefetchGridPage<VendorListItem>(
    client,
    vendorKeys.page(filters, after || null),
    vendorListPath(filters, after || null),
  );
  return (
    <HydrationBoundary state={dehydrate(client)}>
      <VendorsView />
    </HydrationBoundary>
  );
}
