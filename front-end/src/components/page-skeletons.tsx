import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  BarChartSkeleton,
  CardListSkeleton,
  DetailRowsSkeleton,
  DonutSkeleton,
  FilterBarSkeleton,
  KpiSkeleton,
  LegendSkeleton,
  PageHeaderSkeleton,
  PagerSkeleton,
  Skeleton,
  TableSkeleton,
  TimelineSkeleton,
} from "@/components/ui/skeleton";

/**
 * Whole-screen placeholders, one per kind of page. They are shown while a page is being opened
 * (each route's `loading.tsx`) and by the detail screens while their record loads, and mirror
 * the layout that replaces them.
 */

/** Title and description of a card that is loading. */
function CardHeaderSkeleton({ wide = false }: { wide?: boolean }) {
  return (
    <CardHeader aria-hidden="true">
      <div>
        <Skeleton className="h-5 w-40" />
        <Skeleton className={wide ? "mt-2 h-4 w-80 max-w-full" : "mt-2 h-4 w-56 max-w-full"} />
      </div>
    </CardHeader>
  );
}

/** A list screen: title, filter bar, grid, pager (Donors, Donations, Payments, Receipts, Users…). */
export function GridPageSkeleton({
  actions = 1,
  filters = 3,
  columns = 6,
  rows = 8,
}: {
  actions?: number;
  filters?: number;
  columns?: number;
  rows?: number;
}) {
  return (
    <div>
      <PageHeaderSkeleton actions={actions} />
      <Card>
        <FilterBarSkeleton controls={filters} />
        <TableSkeleton rows={rows} columns={columns} label="list" />
        <PagerSkeleton />
      </Card>
    </div>
  );
}

/** The figures, the two charts and their legend, as on the dashboard. */
export function DashboardChartsSkeleton() {
  return (
    <div className="mb-6 flex flex-col gap-4">
      <Skeleton className="h-4 w-72 max-w-full" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <KpiSkeleton key={i} />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeaderSkeleton wide />
          <CardContent>
            <BarChartSkeleton />
            <Skeleton className="mt-3 h-4 w-48" />
          </CardContent>
        </Card>
        <Card>
          <CardHeaderSkeleton />
          <CardContent>
            <DonutSkeleton />
            <LegendSkeleton rows={5} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** The dashboard while it opens: greeting, quick actions, figures, charts, recent donations. */
export function DashboardPageSkeleton() {
  return (
    <div>
      <PageHeaderSkeleton />
      <div aria-hidden="true" className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-4 rounded-card border border-border bg-surface p-4 shadow-soft">
            <Skeleton className="size-11 shrink-0 rounded-input" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="mt-2 h-4 w-44 max-w-full" />
            </div>
          </div>
        ))}
      </div>
      <DashboardChartsSkeleton />
      <Card>
        <CardHeaderSkeleton />
        <TableSkeleton rows={8} columns={5} label="recent donations" />
      </Card>
    </div>
  );
}

/**
 * A record's page (donor, donation, project): breadcrumb and title, a details card on the left,
 * and on the right a table card followed by a timeline or a second table.
 */
export function DetailPageSkeleton({
  second = "table",
  actions = 1,
}: {
  /** What the second card on the right holds. */
  second?: "timeline" | "table" | "none";
  actions?: number;
}) {
  return (
    <div>
      <PageHeaderSkeleton eyebrow actions={actions} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card className="self-start">
          <CardHeader aria-hidden="true" className="items-center justify-start gap-4">
            <Skeleton className="size-12 shrink-0 rounded-full" />
            <div className="min-w-0">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="mt-2 h-4 w-24" />
            </div>
          </CardHeader>
          <CardContent>
            <DetailRowsSkeleton rows={4} />
          </CardContent>
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeaderSkeleton />
            <TableSkeleton rows={3} columns={4} label="records" />
          </Card>
          {second === "none" ? null : (
            <Card>
              <CardHeaderSkeleton wide />
              {second === "timeline" ? <TimelineSkeleton rows={4} /> : <TableSkeleton rows={3} columns={3} label="records" />}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/** Allocations: donations to allocate on the left, open projects on the right. */
export function AllocationsPageSkeleton() {
  return (
    <div>
      <PageHeaderSkeleton />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="self-start">
          <CardHeaderSkeleton />
          <CardListSkeleton rows={4} label="donations" variant="action" />
        </Card>
        <Card className="self-start">
          <CardHeaderSkeleton wide />
          <CardListSkeleton rows={4} label="projects" variant="meter" />
        </Card>
      </div>
    </div>
  );
}

/** A screen that is one card with a short list in it (Reports, Import). */
export function CardPageSkeleton({ rows = 4, columns = 3 }: { rows?: number; columns?: number }) {
  return (
    <div>
      <PageHeaderSkeleton />
      <Card>
        <CardHeaderSkeleton wide />
        <TableSkeleton rows={rows} columns={columns} label="content" />
      </Card>
    </div>
  );
}
