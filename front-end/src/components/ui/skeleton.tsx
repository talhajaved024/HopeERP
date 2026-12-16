import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Loading placeholders. Each one has the shape of what it stands in for (a grid, a chart, a
 * timeline, a notification list…), so the screen does not jump when the data arrives.
 * A group of placeholders is announced once ("Loading …"); the bars themselves are decorative.
 */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      className={cn("skeleton-shimmer animate-shimmer rounded-md", className)}
      {...props}
    />
  );
}

/** Wraps a group of placeholders and names it for screen readers. */
export function SkeletonGroup({
  label,
  className,
  children,
}: {
  /** What is loading, e.g. "donations". */
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" aria-label={`Loading ${label}`} aria-busy="true" className={className}>
      {children}
    </div>
  );
}

/** Varied but stable bar widths, so rows do not look like a ruled sheet. */
const CELL_WIDTHS = ["w-24", "w-32", "w-20", "w-28", "w-16", "w-36"] as const;
export function skeletonWidth(row: number, column: number): string {
  return CELL_WIDTHS[(row * 2 + column * 3) % CELL_WIDTHS.length] ?? "w-24";
}

const times = (n: number) => Array.from({ length: n }, (_, i) => i);

/**
 * A table that is loading: the header band and rows of a real grid. Used where the columns are
 * not known yet (route transitions) and for small tables inside cards; data grids that know
 * their columns show their real header instead (`DataTable loading`).
 */
export function TableSkeleton({
  rows = 6,
  columns = 5,
  label = "table",
}: {
  rows?: number;
  columns?: number;
  label?: string;
}) {
  return (
    <SkeletonGroup label={label} className="w-full overflow-hidden">
      <div className="flex h-9 items-center gap-4 border-b border-border bg-muted/60 px-3">
        {times(columns).map((c) => (
          <div key={c} className={cn("min-w-0", c === columns - 1 ? "ms-auto" : "flex-1")}>
            <Skeleton className="h-3 w-16 max-w-full" />
          </div>
        ))}
      </div>
      <div className="divide-y divide-border">
        {times(rows).map((r) => (
          <div key={r} className="flex h-[41px] items-center gap-4 px-3">
            {times(columns).map((c) => (
              <div key={c} className={cn("min-w-0", c === columns - 1 ? "ms-auto" : "flex-1")}>
                <Skeleton className={cn("h-4 max-w-full", skeletonWidth(r, c))} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </SkeletonGroup>
  );
}

/** The "Showing 1–20 … Previous · Next" strip under a grid. */
export function PagerSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3"
    >
      <Skeleton className="h-4 w-40" />
      <div className="flex items-center gap-2">
        <Skeleton className="h-8 w-24 rounded-input" />
        <Skeleton className="h-8 w-20 rounded-input" />
      </div>
    </div>
  );
}

/** The title block at the top of a page (optional breadcrumb line and action buttons). */
export function PageHeaderSkeleton({
  eyebrow = false,
  actions = 0,
}: {
  eyebrow?: boolean;
  actions?: number;
}) {
  return (
    <div aria-hidden="true" className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {eyebrow ? <Skeleton className="mb-2.5 h-4 w-40" /> : null}
        <Skeleton className="h-8 w-56 max-w-full" />
        <Skeleton className="mt-2 h-4 w-96 max-w-full" />
      </div>
      {actions > 0 ? (
        <div className="flex items-center gap-2">
          {times(actions).map((i) => (
            <Skeleton key={i} className="h-9 w-32 rounded-input" />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The search box and filter controls above a grid. */
export function FilterBarSkeleton({ controls = 3 }: { controls?: number }) {
  return (
    <div
      aria-hidden="true"
      className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
    >
      <Skeleton className="h-9 min-w-48 flex-1 rounded-input" />
      {times(Math.max(0, controls - 1)).map((i) => (
        <Skeleton key={i} className="h-9 w-full rounded-input sm:w-40" />
      ))}
    </div>
  );
}

/** A dashboard figure: label, icon tile, the big number and its hint. */
export function KpiSkeleton() {
  return (
    <div aria-hidden="true" className="rounded-card border border-border bg-surface p-4 shadow-soft">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="size-8 rounded-input" />
      </div>
      <Skeleton className="mt-3 h-7 w-40 max-w-full" />
      <Skeleton className="mt-2.5 h-3 w-36 max-w-full" />
    </div>
  );
}

const BAR_HEIGHTS = ["h-[45%]", "h-[70%]", "h-[55%]", "h-[85%]", "h-[60%]", "h-[95%]"] as const;

/** A grouped bar chart: axis, two bars per month, month labels and the legend. */
export function BarChartSkeleton({ className }: { className?: string }) {
  return (
    <SkeletonGroup label="chart" className={cn("flex h-[260px] w-full flex-col", className)}>
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex flex-col justify-between py-1">
          {times(4).map((i) => (
            <Skeleton key={i} className="h-3 w-10" />
          ))}
        </div>
        <div className="flex flex-1 items-end justify-around gap-2 border-b border-s border-border px-2">
          {BAR_HEIGHTS.map((height, i) => (
            <div key={i} className="flex h-full flex-1 items-end justify-center gap-1">
              <Skeleton className={cn("w-1/3 max-w-7 rounded-b-none", height)} />
              <Skeleton className={cn("w-1/3 max-w-7 rounded-b-none opacity-60", BAR_HEIGHTS[(i + 2) % BAR_HEIGHTS.length])} />
            </div>
          ))}
        </div>
      </div>
      <div className="ms-12 mt-2 flex justify-around">
        {times(6).map((i) => (
          <Skeleton key={i} className="h-3 w-8" />
        ))}
      </div>
      <div className="mt-3 flex justify-center gap-4">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-20" />
      </div>
    </SkeletonGroup>
  );
}

/** A donut chart: the ring only (its legend is `LegendSkeleton`). */
export function DonutSkeleton() {
  return (
    <SkeletonGroup label="chart" className="flex h-[200px] items-center justify-center">
      <div className="relative size-[180px]">
        <Skeleton className="size-full rounded-full" />
        <div className="absolute inset-[26%] rounded-full bg-surface" />
      </div>
    </SkeletonGroup>
  );
}

/** A chart legend that doubles as the data list: dot, label, count. */
export function LegendSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="mt-3 flex flex-col gap-2.5">
      {times(rows).map((i) => (
        <div key={i} className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Skeleton className="size-2.5 rounded-full" />
            <Skeleton className={cn("h-4", skeletonWidth(i, 1))} />
          </div>
          <Skeleton className="h-4 w-6" />
        </div>
      ))}
    </div>
  );
}

/** The bell's list: unread dot, kind badge and time, subject line, byline. */
export function NotificationListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <SkeletonGroup label="notifications" className="divide-y divide-border">
      {times(rows).map((i) => (
        <div key={i} className="flex items-start gap-3 px-4 py-3">
          <Skeleton className="mt-1.5 size-2 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-5 w-28 rounded-full" />
              <Skeleton className="h-3 w-14" />
            </div>
            <Skeleton className={cn("mt-2 h-4 max-w-full", i % 2 ? "w-44" : "w-56")} />
            <Skeleton className={cn("mt-1.5 h-3 max-w-full", i % 2 ? "w-36" : "w-28")} />
          </div>
        </div>
      ))}
    </SkeletonGroup>
  );
}

/** A donor's timeline: round icon on a line, title and date, amount, detail chips. */
export function TimelineSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonGroup label="timeline" className="relative flex flex-col px-5 pb-5">
      {times(rows).map((i) => (
        <div key={i} className="relative flex gap-4 pb-5 last:pb-0">
          {i < rows - 1 ? (
            <span aria-hidden="true" className="absolute start-4 top-9 bottom-0 w-px -translate-x-1/2 bg-border rtl:translate-x-1/2" />
          ) : null}
          <Skeleton className="relative z-10 size-8 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <Skeleton className={cn("h-4 max-w-full", i % 2 ? "w-40" : "w-52")} />
              <Skeleton className="h-4 w-24" />
            </div>
            <div className="mt-2.5 flex items-center gap-2.5">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3 w-28" />
            </div>
          </div>
        </div>
      ))}
    </SkeletonGroup>
  );
}

/** A profile or details card: icon, small label, value — one per row. */
export function DetailRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-4">
      {times(rows).map((i) => (
        <div key={i} className="flex items-start gap-3">
          <Skeleton className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <Skeleton className="h-3 w-16" />
            <Skeleton className={cn("mt-1.5 h-4 max-w-full", skeletonWidth(i, 2))} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A list of bordered cards, as on Allocations: two text lines and an amount line, then either a
 * status badge with a button (`action`) or a funding bar (`meter`).
 */
export function CardListSkeleton({
  rows = 4,
  label,
  variant = "action",
}: {
  rows?: number;
  label: string;
  variant?: "action" | "meter";
}) {
  return (
    <SkeletonGroup label={label} className="flex flex-col gap-2 p-3 sm:p-4">
      {times(rows).map((i) =>
        variant === "action" ? (
          <div key={i} className="flex items-center gap-3 rounded-input border border-border bg-surface p-3">
            <div className="min-w-0 flex-1">
              <Skeleton className={cn("h-4 max-w-full", skeletonWidth(i, 3))} />
              <Skeleton className="mt-1.5 h-3 w-48 max-w-full" />
              <Skeleton className="mt-2 h-4 w-56 max-w-full" />
            </div>
            <Skeleton className="hidden h-5 w-16 rounded-full sm:block" />
            <Skeleton className="h-8 w-24 rounded-input" />
          </div>
        ) : (
          <div key={i} className="rounded-input border border-border bg-surface p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <Skeleton className="h-3 w-24" />
                <Skeleton className={cn("mt-1.5 h-4 max-w-full", i % 2 ? "w-48" : "w-60")} />
              </div>
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="mt-3 h-2 w-full rounded-full" />
            <Skeleton className="mt-1.5 h-3 w-40 max-w-full" />
          </div>
        ),
      )}
    </SkeletonGroup>
  );
}

const BOARD_CARDS = [3, 2, 3, 1, 2] as const;

/** The projects board: one column per status, each with project cards. */
export function BoardSkeleton() {
  return (
    <SkeletonGroup label="project board" className="flex gap-3 overflow-x-hidden p-3 sm:p-4">
      {BOARD_CARDS.map((cards, column) => (
        <div key={column} className="flex w-64 shrink-0 flex-col rounded-card border border-border bg-muted/40 xl:w-auto xl:flex-1">
          <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-3 w-4" />
          </div>
          <div className="flex min-h-24 flex-col gap-2 px-2 pb-2">
            {times(cards).map((i) => (
              <div key={i} className="rounded-input border border-border bg-surface p-3 shadow-soft">
                <Skeleton className="h-3 w-20" />
                <Skeleton className={cn("mt-1.5 h-4 max-w-full", (i + column) % 2 ? "w-32" : "w-40")} />
                <Skeleton className="mt-2 h-3 w-28" />
                <Skeleton className="mt-3 h-2 w-full rounded-full" />
                <Skeleton className="mt-2 h-3 w-20" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </SkeletonGroup>
  );
}

/** A map that is loading: the canvas with a few pins and the zoom control. */
export function MapSkeleton() {
  return (
    <SkeletonGroup label="map" className="relative h-[28rem] w-full overflow-hidden">
      <Skeleton className="size-full rounded-none" />
      <div aria-hidden="true" className="absolute end-3 top-3 flex flex-col gap-px overflow-hidden rounded-input border border-border bg-surface">
        <div className="size-8 border-b border-border" />
        <div className="size-8" />
      </div>
      {["start-[22%] top-[38%]", "start-[48%] top-[26%]", "start-[61%] top-[58%]", "start-[36%] top-[66%]"].map((position) => (
        <span key={position} aria-hidden="true" className={cn("absolute size-4 rounded-full border-2 border-surface bg-border", position)} />
      ))}
    </SkeletonGroup>
  );
}

/** A form beside a document preview, as in the completion-report builder. */
export function FormWithPreviewSkeleton() {
  return (
    <SkeletonGroup label="report" className="grid gap-4 px-5 pb-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex flex-col gap-4">
        <div>
          <Skeleton className="h-4 w-20" />
          <Skeleton className="mt-2 h-44 w-full rounded-input" />
          <Skeleton className="mt-2 h-3 w-56 max-w-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-36 rounded-input" />
          <Skeleton className="h-9 w-40 rounded-input" />
        </div>
      </div>
      <div>
        <Skeleton className="mb-2 h-4 w-16" />
        <div className="h-[70dvh] rounded-input border border-border p-6">
          <Skeleton className="mx-auto h-6 w-1/2" />
          <Skeleton className="mt-6 h-3 w-full" />
          <Skeleton className="mt-2 h-3 w-11/12" />
          <Skeleton className="mt-2 h-3 w-4/5" />
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Skeleton className="aspect-[4/3] w-full" />
            <Skeleton className="aspect-[4/3] w-full" />
          </div>
        </div>
      </div>
    </SkeletonGroup>
  );
}
