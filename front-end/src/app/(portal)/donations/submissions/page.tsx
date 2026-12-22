import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { DonationSubmission } from "@hope/shared";
import { submissionKeys, submissionPath } from "@/features/submissions/api";
import { SubmissionsView } from "@/features/submissions/submissions-view";
import { loadParams, parseStatus } from "@/features/submissions/search-params";
import { getQueryClient } from "@/lib/query-client";
import { prefetchGridPage } from "@/lib/server/prefetch";
import { requireSubmissionAccess } from "./require-access";

export const metadata = { title: "Donor submissions" };
export default async function SubmissionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireSubmissionAccess();
  const params = await loadParams(searchParams);
  const status = parseStatus(params.status);
  const cursor = params.after || null;
  const client = getQueryClient();
  await prefetchGridPage<DonationSubmission>(
    client,
    submissionKeys.page(status, cursor),
    submissionPath.page(status, cursor),
  );
  return (
    <HydrationBoundary state={dehydrate(client)}>
      <SubmissionsView />
    </HydrationBoundary>
  );
}
