"use client";

import { Collapsible } from "@/components/ui/collapsible";
import { useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { chunkFallback } from "@/components/app-update";
import Link from "@/components/shell/portal-link";
import { ArrowDownRight, ArrowUpRight, FolderKanban, HandCoins, Hourglass, UsersRound, type LucideIcon } from "lucide-react";
import type { DashboardSummary } from "@hope/shared";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Money } from "@/components/ui/money";
import { Select } from "@/components/ui/select";
import { DashboardChartsSkeleton } from "@/components/page-skeletons";
import { BarChartSkeleton, DonutSkeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useLookups } from "@/components/shell/lookups-context";
import { TONE_COLORS } from "@/features/dashboard/pipeline-colors";
import { percentChange } from "@/features/dashboard/trend";

// Recharts is heavy: it loads after the figures are already on screen.
const CollectionsChart = dynamic(() => import("@/features/dashboard/components/dashboard-charts").then((m) => m.CollectionsChart).catch(chunkFallback), {
  ssr: false,
  loading: () => <BarChartSkeleton />,
});
const PipelineDonut = dynamic(() => import("@/features/dashboard/components/dashboard-charts").then((m) => m.PipelineDonut).catch(chunkFallback), {
  ssr: false,
  loading: () => <DonutSkeleton />,
});

/** Counts up to `target` once (docs/01-frontend.md §4); jumps straight there with reduced motion. */
function useCountUp(target: number): number {
  // Starts at the real value (also what the server renders), so nothing is ever "0" for a
  // reader who does not get the animation. A few lines of requestAnimationFrame instead of an
  // animation library keeps ~25 kB out of the dashboard's first load.
  const [value, setValue] = useState(target);
  useEffect(() => {
    if (target === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const DURATION_MS = 900;
    let frame = 0;
    let start: number | undefined;
    const step = (now: number) => {
      start ??= now;
      const progress = Math.min(1, (now - start) / DURATION_MS);
      // ease-out cubic
      setValue(progress === 1 ? target : target * (1 - (1 - progress) ** 3));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

function Kpi({
  label,
  icon: Icon,
  value,
  hint,
}: {
  label: string;
  icon: LucideIcon;
  /** The exact value, already formatted; shown once the count-up lands. */
  value: { target: number; exact: string; format: (n: number) => string };
  hint?: ReactNode;
}) {
  const current = useCountUp(value.target);
  return (
    <Card className="lift relative overflow-hidden p-4">
      {/* The website's blue band, as a thin strip along the top. */}
      <span aria-hidden="true" className="brand-gradient absolute inset-x-0 top-0 h-[3px]" />
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">{label}</p>
        <span className="brand-gradient inline-flex size-8 items-center justify-center rounded-input text-white shadow-sm">
          <Icon className="size-4" aria-hidden="true" />
        </span>
      </div>
      {/* Screen readers get the final figure, not every frame of the animation. */}
      <p className="font-display tabular mt-1.5 text-[22px] leading-8 font-bold text-heading">
        <span className="sr-only">{value.exact}</span>
        <span aria-hidden="true">{current === value.target ? value.exact : value.format(current)}</span>
      </p>
      <p className="mt-1 min-h-5 text-xs text-muted">{hint}</p>
    </Card>
  );
}

function Trend({ current, previous }: { current: string; previous: string }) {
  const change = percentChange(current, previous);
  if (change === null) return <>No collections last month to compare</>;
  const up = change >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium", up ? "tone-success" : "tone-danger", "text-[color-mix(in_oklab,var(--tone)_62%,var(--text))]")}>
      <Icon className="size-3.5" aria-hidden="true" />
      {up ? "Up" : "Down"} {Math.abs(change)}% on last month
    </span>
  );
}

const whole = new Intl.NumberFormat("en");
const count = (n: number) => ({ target: n, exact: whole.format(n), format: (v: number) => whole.format(Math.round(v)) });

export function DashboardOverview({ summary }: { summary: DashboardSummary }) {
  const [selected, setSelected] = useState(summary.currencies[0]?.currency ?? "");
  const figures = summary.currencies.find((c) => c.currency === selected) ?? summary.currencies[0];
  const money = (amount: string) => ({
    target: Number(amount),
    exact: formatMoney(amount, figures?.currency ?? "PKR"),
    format: (v: number) => formatMoney(v.toFixed(2), figures?.currency ?? "PKR"),
  });

  const { statuses } = useLookups();
  const slices = statuses("project_status").map(({ code, label, tone }) => ({
    status: code,
    label,
    tone,
    count: summary.pipeline[code as keyof typeof summary.pipeline] ?? 0,
  }));
  const totalProjects = slices.reduce((sum, slice) => sum + slice.count, 0);

  return (
    <div className="mb-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">Monthly figures as of {formatDateTime(summary.asOf)} · refreshed every 10 minutes</p>
        {summary.currencies.length > 1 ? (
          <div className="w-28">
            <Select value={figures?.currency} onChange={next => setSelected(next)} aria-label="Currency shown">
              {summary.currencies.map((c) => (
                <option key={c.currency} value={c.currency}>
                  {c.currency}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Collected this month"
          icon={HandCoins}
          value={money(figures?.collectedThisMonth ?? "0.00")}
          hint={figures ? <Trend current={figures.collectedThisMonth} previous={figures.collectedLastMonth} /> : "No donations yet"}
        />
        <Kpi
          label="Outstanding"
          icon={Hourglass}
          value={money(figures?.outstanding ?? "0.00")}
          hint={
            figures && figures.outstandingDonations > 0 ? (
              <Link href="/donations?status=pending&from=any&to=any"className="underline underline-offset-4 hover:text-fg">
                {figures.outstandingDonations} {figures.outstandingDonations === 1 ? "donation" : "donations"} not fully paid
              </Link>
            ) : (
              "Every donation is fully paid"
            )
          }
        />
        <Kpi label="Active projects" icon={FolderKanban} value={count(summary.activeProjects)} hint="Funded or in progress" />
        <Kpi label="Families served" icon={UsersRound} value={count(summary.familiesServed)} hint="On completed projects" />
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Collections vs pledges</CardTitle>
              <CardDescription>
                Donations dated in each of the last six months{figures ? `, in ${figures.currency}` : ""}, and how much of them has been paid.
              </CardDescription>
            </div>
          </CardHeader>
          {figures ? (
            <CardContent>
              <figure aria-label="Bar chart of pledged and collected amounts per month">
                <CollectionsChart months={figures.monthly} currency={figures.currency} />
              </figure>
              <Collapsible className="mt-3 text-sm" triggerClassName="cursor-pointer rounded-sm text-muted hover:text-fg" label="Show these figures as a table">
                <table className="mt-2 w-full text-start">
                  <caption className="sr-only">Pledged and collected per month</caption>
                  <thead>
                    <tr className="text-xs text-muted">
                      <th scope="col" className="py-1 text-start font-medium">Month</th>
                      <th scope="col" className="py-1 text-end font-medium">Donations</th>
                      <th scope="col" className="py-1 text-end font-medium">Pledged</th>
                      <th scope="col" className="py-1 text-end font-medium">Collected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {figures.monthly.map((m) => (
                      <tr key={m.month} className="border-t border-border">
                        <th scope="row" className="py-1 text-start font-normal">{m.month.slice(0, 7)}</th>
                        <td className="tabular py-1 text-end">{m.donations}</td>
                        <td className="py-1 text-end"><Money amount={m.pledged} currency={figures.currency} /></td>
                        <td className="py-1 text-end"><Money amount={m.collected} currency={figures.currency} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Collapsible>
            </CardContent>
          ) : (
            <EmptyState icon={HandCoins} title="No donations yet" description="The chart fills in as donations are recorded." />
          )}
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Project pipeline</CardTitle>
              <CardDescription>
                {totalProjects} {totalProjects === 1 ? "project" : "projects"} by status.
              </CardDescription>
            </div>
          </CardHeader>
          {totalProjects === 0 ? (
            <EmptyState icon={FolderKanban} title="No projects yet" description="Projects appear here by status." />
          ) : (
            <CardContent>
              <figure aria-label="Donut chart of projects by status">
                <PipelineDonut slices={slices.filter((slice) => slice.count > 0)} />
              </figure>
              {/* The list is the data: the chart's colours are never the only signal. */}
              <ul className="mt-3 flex flex-col gap-1.5 text-sm">
                {slices.map((slice) => (
                  <li key={slice.status} className="flex items-center justify-between gap-3">
                    <Link href={`/projects?status=${slice.status}`} className="flex items-center gap-2 rounded-sm underline-offset-4 hover:underline">
                      <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: TONE_COLORS[slice.tone] }} />
                      {slice.label}
                    </Link>
                    <span className="tabular font-medium">{slice.count}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          )}
        </Card>
      </div>
    </div>
  );
}

/** Figure cards, bar chart and donut with its legend, while the summary loads. */
export function DashboardOverviewSkeleton() {
  return <DashboardChartsSkeleton />;
}
