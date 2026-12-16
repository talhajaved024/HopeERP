import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "@/components/shell/portal-link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { QUICK_ACTIONS } from "@/components/shell/nav";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TableSkeleton } from "@/components/ui/skeleton";
import { DashboardWidgets } from "@/app/(portal)/dashboard/widgets";
import { DashboardOverviewSkeleton } from "@/features/dashboard/components/dashboard-overview";
import { RecentDonations } from "@/features/donations/components/recent-donations";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { OwnRecordsHint } from "@/components/own-records-hint";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  // Deduplicated with the layout's call (React cache): one GET /auth/me per request.
  const { user, permissions, viewAs } = await requireSession();
  const firstName = user.fullName.trim().split(/\s+/)[0] ?? user.fullName;
  const actions = viewAs && !viewAs.canWrite ? [] : QUICK_ACTIONS.filter((action) => can(permissions, action.permission));

  return (
    <>
      <PageHeader
        title={`Welcome back, ${firstName}`}
        description={<>Signed in as {user.roleLabel}. Here is the latest giving activity.<OwnRecordsHint on="dashboard" /></>}
      />

      {actions.length > 0 ? (
        <section aria-labelledby="quick-actions" className="mb-6">
          <h2 id="quick-actions" className="sr-only">
            Quick actions
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {actions.map(({ href, label, description, icon: Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="group flex items-center gap-4 rounded-card border border-border bg-surface p-4 shadow-soft transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-primary"
                >
                  <span className="tone-primary tone-soft inline-flex size-11 shrink-0 items-center justify-center rounded-input border">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{label}</span>
                    <span className="block truncate text-sm text-muted">{description}</span>
                  </span>
                  <ArrowRight
                    className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {can(permissions, "donors:read") ? (
        <Suspense fallback={<DashboardOverviewSkeleton />}>
          <DashboardWidgets />
        </Suspense>
      ) : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Recent donations</CardTitle>
            <CardDescription>The eight most recent pledges and gifts.</CardDescription>
          </div>
          <Link
            href="/donations"
            className="inline-flex items-center gap-1 rounded-sm text-sm font-medium text-primary-text underline-offset-4 hover:underline"
          >
            View all
            <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
          </Link>
        </CardHeader>
        <Suspense fallback={<TableSkeleton rows={8} columns={5} label="recent donations" />}>
          <RecentDonations />
        </Suspense>
      </Card>
    </>
  );
}
