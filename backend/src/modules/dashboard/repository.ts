import { sql } from "drizzle-orm";
import type { ProjectStatus } from "@hope/shared";
import type { Executor } from "../../db/client";
import { ownedBy, type RecordScope } from "../access/scope";

/** Raw SQL: the reporting view, the materialized view and its refresh function are not tables. */
async function rows<T extends Record<string, unknown>>(ex: Executor, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await ex.execute(query)).rows as T[];
}

/** The six months shown on the dashboard, oldest first, as `YYYY-MM-01`. */
export async function lastSixMonths(ex: Executor): Promise<string[]> {
  const result = await rows<{ month: string }>(
    ex,
    sql`SELECT to_char(m, 'YYYY-MM-DD') AS month
        FROM generate_series(date_trunc('month', current_date) - interval '5 months',
                             date_trunc('month', current_date), interval '1 month') AS m
        ORDER BY m`,
  );
  return result.map((row) => row.month);
}

/**
 * The same figures as `mv_dashboard_monthly`, worked out live from the donations in scope, for a
 * role that doesn't see all records (the view sums everyone's). Uses donations_owner_list_idx.
 */
function ownMonthly(ex: Executor, scope: RecordScope) {
  return rows<{ month: string; currency: string; donations: number; pledged: string; collected: string }>(
    ex,
    sql`SELECT to_char(date_trunc('month', d.donation_date), 'YYYY-MM-DD') AS month, d.currency::text AS currency,
               count(*)::int AS donations, sum(d.amount)::numeric(14,2)::text AS pledged,
               sum(d.amount_paid)::numeric(14,2)::text AS collected
        FROM app.donations d
        WHERE ${ownedBy(scope, sql`d.created_by`)}
          AND d.donation_date >= date_trunc('month', current_date) - interval '5 months'
        GROUP BY 1, 2`,
  );
}

export function monthly(ex: Executor, scope: RecordScope) {
  if (!scope.all) return ownMonthly(ex, scope);
  return rows<{ month: string; currency: string; donations: number; pledged: string; collected: string }>(
    ex,
    sql`SELECT to_char(month, 'YYYY-MM-DD') AS month, currency::text AS currency, donations::int AS donations,
               pledged::numeric(14,2)::text AS pledged, collected::numeric(14,2)::text AS collected
        FROM app.mv_dashboard_monthly
        WHERE month >= date_trunc('month', current_date) - interval '5 months'`,
  );
}

/** Every currency that has ever had a donation (in scope), busiest first. */
export function currencies(ex: Executor, scope: RecordScope) {
  if (!scope.all) {
    return rows<{ currency: string }>(
      ex,
      sql`SELECT currency::text AS currency FROM app.donations WHERE ${ownedBy(scope, sql`created_by`)}
          GROUP BY currency ORDER BY count(*) DESC, currency`,
    );
  }
  return rows<{ currency: string }>(
    ex,
    sql`SELECT currency::text AS currency FROM app.mv_dashboard_monthly
        GROUP BY currency ORDER BY sum(donations) DESC, currency`,
  );
}

/** Live, from the partial index on pending / partially paid donations. */
export function outstanding(ex: Executor, scope: RecordScope) {
  const owner = scope.all ? sql`` : sql` AND ${ownedBy(scope, sql`created_by`)}`;
  return rows<{ currency: string; outstanding: string; donations: number }>(
    ex,
    sql`SELECT currency::text AS currency, sum(amount - amount_paid)::numeric(14,2)::text AS outstanding,
               count(*)::int AS donations
        FROM app.donations WHERE status IN ('pending', 'partially_paid')${owner} GROUP BY currency`,
  );
}

export function pipeline(ex: Executor) {
  return rows<{ status: ProjectStatus; projects: number }>(
    ex,
    sql`SELECT status::text AS status, count(*)::int AS projects FROM app.projects GROUP BY status`,
  );
}

export async function familiesServed(ex: Executor): Promise<number> {
  const [row] = await rows<{ families: number }>(
    ex,
    sql`SELECT COALESCE(sum(b.family_count), 0)::int AS families
        FROM app.beneficiaries b JOIN app.projects p ON p.id = b.project_id
        WHERE p.status = 'completed'`,
  );
  return row?.families ?? 0;
}

/** ISO-8601 in UTC, formatted by the database (the driver hands timestamps over as raw text). */
export async function refreshedAt(ex: Executor): Promise<string> {
  const [row] = await rows<{ refreshed_at: string }>(
    ex,
    sql`SELECT to_char(refreshed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS refreshed_at
        FROM app.dashboard_refreshes`,
  );
  return row?.refreshed_at ?? new Date(0).toISOString();
}

/** `REFRESH MATERIALIZED VIEW CONCURRENTLY`, through the SECURITY DEFINER function (migration 0003). */
export async function refresh(ex: Executor): Promise<void> {
  await ex.execute(sql`SELECT app.refresh_dashboard()`);
}
