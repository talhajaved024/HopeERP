import { TriangleAlert } from "lucide-react";
import type { DashboardSummary } from "@hope/shared";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { DashboardOverview } from "@/features/dashboard/components/dashboard-overview";
import { apiFetch } from "@/lib/api-client";

/** Streams in behind a Suspense boundary: the page shell and quick actions never wait for it. */
export async function DashboardWidgets() {
  let summary: DashboardSummary;
  try {
    summary = await apiFetch<DashboardSummary>("/dashboard/summary");
  } catch {
    return (
      <Card className="mb-6">
        <EmptyState icon={TriangleAlert} title="The dashboard figures couldn't be loaded" description="Refresh the page to try again." />
      </Card>
    );
  }
  return <DashboardOverview summary={summary} />;
}
