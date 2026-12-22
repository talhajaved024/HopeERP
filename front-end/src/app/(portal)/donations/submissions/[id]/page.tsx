import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { notFound } from "next/navigation";
import { idSchema, type DonationSubmission } from "@hope/shared";
import { submissionKeys, submissionPath } from "@/features/submissions/api";
import { SubmissionDetail } from "@/features/submissions/submission-detail";
import { getQueryClient } from "@/lib/query-client";
import { apiFetch } from "@/lib/api-client";
import { isApiError } from "@/lib/problem";
import { requireSubmissionAccess } from "../require-access";

export const metadata = { title: "Donor submission" };
export default async function SubmissionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSubmissionAccess();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const client = getQueryClient();
  try {
    client.setQueryData(
      submissionKeys.detail(id),
      await apiFetch<DonationSubmission>(submissionPath.detail(id)),
    );
  } catch (error) {
    if (isApiError(error) && error.status === 404) notFound();
    throw error;
  }
  return (
    <HydrationBoundary state={dehydrate(client)}>
      <SubmissionDetail id={id} />
    </HydrationBoundary>
  );
}
