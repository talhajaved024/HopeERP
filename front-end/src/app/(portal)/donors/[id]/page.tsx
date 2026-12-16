import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { idSchema, type Donation, type Donor, type DonorTimeline } from "@hope/shared";
import { donationKeys, donationPaths, normalizeDonationFilters } from "@/features/donations/api";
import { donorKeys, donorPaths } from "@/features/donors/api";
import { DonorDetailView } from "@/features/donors/components/donor-detail-view";
import { apiFetch } from "@/lib/api-client";
import { isApiError } from "@/lib/problem";
import { getQueryClient } from "@/lib/query-client";
import { prefetchFirstPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Donor" };

export default async function DonorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  let donor: Donor;
  try {
    donor = await apiFetch<Donor>(donorPaths.detail(id));
  } catch (error) {
    if (isApiError(error) && error.status === 404) notFound();
    throw error;
  }

  const queryClient = getQueryClient();
  queryClient.setQueryData(donorKeys.detail(id), donor);
  const donationFilters = normalizeDonationFilters({ donorId: id });
  await Promise.all([
    queryClient.prefetchQuery({
      queryKey: donorKeys.timeline(id),
      queryFn: () => apiFetch<DonorTimeline>(donorPaths.timeline(id)),
    }),
    prefetchFirstPage<Donation>(queryClient, donationKeys.list(donationFilters), (cursor) => donationPaths.list(donationFilters, cursor)),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <DonorDetailView id={id} />
    </HydrationBoundary>
  );
}
