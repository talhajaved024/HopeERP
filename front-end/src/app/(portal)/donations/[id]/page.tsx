import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { idSchema, type DonationDetail } from "@hope/shared";
import { donationKeys, donationPaths } from "@/features/donations/api";
import { DonationDetailView } from "@/features/donations/components/donation-detail-view";
import { apiFetch } from "@/lib/api-client";
import { isApiError } from "@/lib/problem";
import { getQueryClient } from "@/lib/query-client";

export const metadata: Metadata = { title: "Donation" };

export default async function DonationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  let donation: DonationDetail;
  try {
    donation = await apiFetch<DonationDetail>(donationPaths.detail(id));
  } catch (error) {
    if (isApiError(error) && error.status === 404) notFound();
    throw error;
  }

  const queryClient = getQueryClient();
  queryClient.setQueryData(donationKeys.detail(id), donation);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <DonationDetailView id={id} />
    </HydrationBoundary>
  );
}
