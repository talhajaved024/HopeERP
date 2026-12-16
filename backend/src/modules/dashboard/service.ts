import { PROJECT_STATUSES, type DashboardCurrency, type DashboardSummary, type ProjectStatus } from "@hope/shared";
import { db } from "../../db/client";
import type { RecordScope } from "../access/scope";
import * as repo from "./repository";

const ZERO = "0.00";

/**
 * KPIs for the dashboard (docs/02-backend.md §8). Monthly money figures come from
 * `mv_dashboard_monthly`, refreshed every 10 minutes — `asOf` says when. Outstanding balances
 * and project counts are cheap and read live. Nothing is ever summed across currencies.
 *
 * A role that sees only its own records gets money figures from its own donations, read live
 * (so `asOf` is now). Projects are shared, so the pipeline and families served stay organisation-wide.
 */
export async function getSummary(scope: RecordScope): Promise<DashboardSummary> {
  const [months, monthly, currencies, outstanding, pipelineRows, familiesServed, asOf] = await Promise.all([
    repo.lastSixMonths(db),
    repo.monthly(db, scope),
    repo.currencies(db, scope),
    repo.outstanding(db, scope),
    repo.pipeline(db),
    repo.familiesServed(db),
    scope.all ? repo.refreshedAt(db) : Promise.resolve(new Date().toISOString()),
  ]);

  // A currency can have outstanding donations before the view has caught up with them.
  const codes = [...new Set([...currencies.map((c) => c.currency), ...outstanding.map((o) => o.currency)])];
  const thisMonth = months[months.length - 1];
  const lastMonth = months[months.length - 2];

  const perCurrency: DashboardCurrency[] = codes.map((currency) => {
    const mine = monthly.filter((row) => row.currency === currency);
    const of = (month: string | undefined) => mine.find((row) => row.month === month);
    const open = outstanding.find((row) => row.currency === currency);
    return {
      currency,
      collectedThisMonth: of(thisMonth)?.collected ?? ZERO,
      collectedLastMonth: of(lastMonth)?.collected ?? ZERO,
      outstanding: open?.outstanding ?? ZERO,
      outstandingDonations: open?.donations ?? 0,
      monthly: months.map((month) => ({
        month,
        pledged: of(month)?.pledged ?? ZERO,
        collected: of(month)?.collected ?? ZERO,
        donations: of(month)?.donations ?? 0,
      })),
    };
  });

  const pipeline = Object.fromEntries(PROJECT_STATUSES.map((status) => [status, 0])) as Record<ProjectStatus, number>;
  for (const row of pipelineRows) pipeline[row.status] = row.projects;

  return {
    asOf,
    currencies: perCurrency,
    pipeline,
    activeProjects: pipeline.funded + pipeline.in_progress,
    familiesServed,
  };
}

/** Run by the repeating maintenance job; also callable directly (tests, one-off scripts). */
export async function refreshDashboard(): Promise<{ refreshed: true }> {
  await repo.refresh(db);
  return { refreshed: true };
}
