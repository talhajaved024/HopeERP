import { HandCoins, TriangleAlert } from "lucide-react";
import type { Donation, Paginated } from "@hope/shared";
import { EmptyState } from "@/components/ui/empty-state";
import { DonationTable } from "@/features/donations/components/donation-table";
// Server Component: the only feature file that talks to the API directly (dashboard widget).
// eslint-disable-next-line no-restricted-imports
import { apiFetch } from "@/lib/api-client";
import { isApiError } from "@/lib/problem";

const RECENT_LIMIT = 8;

/** Streams in behind a Suspense boundary on the dashboard. */
export async function RecentDonations() {
  let donations: Donation[];
  try {
    const page = await apiFetch<Paginated<Donation>>(`/donations?limit=${RECENT_LIMIT}`);
    donations = page.data;
  } catch (error) {
    const forbidden = isApiError(error) && error.status === 403;
    return (
      <EmptyState
        icon={TriangleAlert}
        title={forbidden ? "You don't have access to donations" : "Recent donations couldn't be loaded"}
        description={forbidden ? undefined : "Refresh the page to try again."}
      />
    );
  }

  if (donations.length === 0) {
    return <EmptyState icon={HandCoins} title="No donations yet" description="New donations will show up here." />;
  }
  return <DonationTable donations={donations} caption="Recent donations" />;
}
