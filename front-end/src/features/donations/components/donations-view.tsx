"use client";

import { DatePicker } from "@/components/ui/date-picker";
import { SearchableSelect } from "@/components/ui/combobox";
import { useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import Link, { usePortalNavigate } from "@/components/shell/portal-link";
import { DonationAmount } from "@/features/payment-proofs/proof-trigger";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarRange, HandCoins, MoreHorizontal, Pencil, Plus, X } from "lucide-react";
import { useQueryStates } from "nuqs";
import type { Donation } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { Pager } from "@/components/pager";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useCan } from "@/components/shell/session-context";
import { ExportMenu } from "@/components/export-menu";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { PagerSkeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PaymentMethodName, useLookups } from "@/components/shell/lookups-context";
import { ANY_DATE, currentMonthRange, dateParam, resolveDateRange } from "@/lib/date-range";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { normalizeDonationFilters } from "@/features/donations/api";
import { EditDonationSheet, NewDonationSheet } from "@/features/lazy-forms";
import { useDonationPage } from "@/features/donations/hooks/use-donations";
import { donationSearchParams } from "@/features/donations/search-params";
import { OwnRecordsHint } from "@/components/own-records-hint";

const baseColumns: ColumnDef<Donation>[] = [
  {
    id: "recordNo",
    header: "Record No",
    cell: ({ row }) => (
      <Link href={`/donations/${row.original.id}`} className="rounded-sm underline-offset-4 hover:text-primary-text hover:underline">
        <CodeText className="font-medium">{row.original.recordNo}</CodeText>
      </Link>
    ),
  },
  {
    id: "date",
    header: "Date",
    cell: ({ row }) => (
      <Link
        href={`/donations/${row.original.id}`}
        className="rounded-sm font-medium whitespace-nowrap underline-offset-4 hover:text-primary-text hover:underline"
      >
        {formatDate(row.original.donationDate)}
      </Link>
    ),
  },
  {
    id: "donor",
    header: "Donor",
    cell: ({ row }) => (
      <div className="min-w-36">
        <Link
          href={`/donors/${row.original.donorId}`}
          className="rounded-sm underline-offset-4 hover:text-primary-text hover:underline"
        >
          {row.original.donorName}
        </Link>
        <p>
          <CodeText className="text-xs text-muted">{row.original.donorCode}</CodeText>
        </p>
      </div>
    ),
  },
  {
    id: "purpose",
    header: "Purpose",
    meta: { className: "hidden lg:table-cell" },
    cell: ({ row }) => (
      <div className="max-w-64">
        <p className="truncate">{row.original.purpose ?? <span className="text-muted">—</span>}</p>
        {row.original.campaignName ? (
          <p className="truncate text-xs text-muted">{row.original.campaignName}</p>
        ) : null}
      </div>
    ),
  },
  {
    id: "project",
    header: "Project",
    meta: { className: "hidden xl:table-cell" },
    cell: ({ row }) =>
      row.original.projects.length > 0 ? (
        <span className="block max-w-40 truncate">{row.original.projects.join(", ")}</span>
      ) : (
        <span className="text-muted">—</span>
      ),
  },
  {
    id: "paidVia",
    header: "Paid via",
    meta: { className: "hidden xl:table-cell" },
    cell: ({ row }) => (row.original.paidVia ? <PaymentMethodName code={row.original.paidVia} /> : <span className="text-muted">—</span>),
  },
  {
    id: "status",
    header: "Status",
    cell: ({ row }) => (
      <div className="flex flex-col items-start gap-1">
        <StatusBadge status={row.original.status} />
        {row.original.receiptNo ? <CodeText className="text-xs text-muted">{row.original.receiptNo}</CodeText> : null}
      </div>
    ),
  },
  {
    id: "amount",
    header: "Amount",
    meta: { align: "end" },
    cell: ({ row }) => <DonationAmount donation={row.original} />,
  },
  {
    id: "paid",
    header: "Paid",
    meta: { align: "end", className: "hidden md:table-cell" },
    cell: ({ row }) => <Money amount={row.original.amountPaid} currency={row.original.currency} />,
  },
  {
    id: "remaining",
    header: "Remaining",
    meta: { align: "end", className: "hidden sm:table-cell" },
    cell: ({ row }) => (
      <Money
        amount={row.original.amountRemaining}
        currency={row.original.currency}
        muted={row.original.status === "paid"}
      />
    ),
  },
];

const chipClass =
  "inline-flex h-8 items-center rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors";

export function DonationsView() {
  const navigate = usePortalNavigate();
  const canCreate = useCan("donations:write");
  const [editing, setEditing] = useState<Donation | null>(null);
  const columns: ColumnDef<Donation>[] = canCreate ? [...baseColumns, {
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    meta: { align: "end", className: "w-12" },
    cell: ({ row }) => (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for donation ${row.original.recordNo}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setEditing(row.original)}>
            <Pencil aria-hidden="true" />
            Edit
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  }] : baseColumns;
  const [params, setParams] = useQueryStates(donationSearchParams, {
    shallow: true,
    history: "replace",
  });
  const { statuses, statusLabel, donationSources } = useLookups();
  // A Record No is looked up across all dates: the month default would hide older records.
  const byNumber = /^\d{1,10}$/.test(params.no.trim());
  // No dates in the URL means the current month; an emptied field means no limit on that side.
  const range = resolveDateRange(params.from, params.to);
  const month = currentMonthRange();
  const filters = normalizeDonationFilters({
    status: params.status,
    from: byNumber ? "" : range.from,
    to: byNumber ? "" : range.to,
    recordNo: params.no,
    source: params.source,
  });
  const hasFilters = Boolean(filters.status || filters.from || filters.to || filters.recordNo || filters.source);
  const changed = Boolean(filters.status || filters.recordNo || filters.source) || !range.isDefault;

  const createOpen = canCreate && params.new;
  const setCreateOpen = (open: boolean) => void setParams({ new: open ? true : null });

  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const query = useDonationPage(filters, pager.cursor);
  const donations = query.data?.data ?? [];
  const turningPage = query.isFetching && query.isPlaceholderData;
  const refreshing = query.isFetching && !query.isPending && !query.isPlaceholderData;

  return (
    <>
      <PageHeader
        title="Donations"
        description={<>Pledges and gifts, with what has been paid so far.<OwnRecordsHint on="money" /></>}
        actions={
          <>
            <ExportMenu resource="donations" filters={{ ...filters }} />
            {canCreate ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden="true" />
                New donation
              </Button>
            ) : null}
          </>
        }
      />

      <Card>
        <div
          className="flex flex-col gap-3 border-b border-border p-3 sm:p-4"
          role="search"
          aria-label="Filter donations"
        >
          <div
            role="group"
            aria-label="Filter by status"
            className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1"
          >
            {["", ...statuses("payment_status").map((s) => s.code)].map((status) => {
              const active = filters.status === status;
              return (
                <button
                  key={status || "all"}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void setParams({ status: status || null })}
                  className={cn(
                    chipClass,
                    active
                      ? "border-transparent bg-primary-solid text-primary-solid-fg"
                      : "border-border bg-surface text-muted hover:bg-muted hover:text-fg",
                  )}
                >
                  {status ? statusLabel(status, "payment_status") : "All"}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted sm:w-32 sm:flex-none">
              Record No
              <Input
                inputMode="numeric"
                autoComplete="off"
                placeholder="e.g. 125"
                className="tabular"
                value={params.no}
                maxLength={10}
                onChange={(event) => void setParams({ no: event.target.value.replace(/\D/g, "") || null })}
              />
            </label>
            <div className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted sm:w-48 sm:flex-none">
              <label htmlFor="filter-source">Source</label>
              <SearchableSelect id="filter-source"
                value={filters.source}
                onChange={(next) => void setParams({ source: next || null })}
              >
                <option value="">All sources</option>
                {donationSources.map((source) => (
                  <option key={source.code} value={source.code}>
                    {source.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted sm:w-40 sm:flex-none">
              <label htmlFor="filter-from">From</label>
              <DatePicker id="filter-from"
                value={filters.from}
                disabled={byNumber}
                max={filters.to || undefined}
                onChange={next => void setParams({ from: dateParam(next, month.from) })}
              />
            </div>
            <div className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted sm:w-40 sm:flex-none">
              <label htmlFor="filter-to">To</label>
              <DatePicker id="filter-to"
                value={filters.to}
                disabled={byNumber}
                min={filters.from || undefined}
                onChange={next => void setParams({ to: dateParam(next, month.to) })}
              />
            </div>
            {!byNumber && (filters.from || filters.to) ? (
              <Button
                variant="ghost"
                size="sm"
                className="mb-1"
                onClick={() => void setParams({ from: ANY_DATE, to: ANY_DATE })}
              >
                <CalendarRange aria-hidden="true" />
                All dates
              </Button>
            ) : null}
            {changed ? (
              <Button
                variant="ghost"
                size="sm"
                className="mb-1"
                onClick={() => void setParams({ status: null, from: null, to: null, no: null, source: null })}
              >
                <X aria-hidden="true" />
                Reset to this month
              </Button>
            ) : null}
          </div>
        </div>

        <div
          className={cn("transition-opacity", refreshing && "opacity-60")}
          aria-busy={query.isFetching}
        >
          {query.isError ? (
            <QueryError error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <>
              <DataTable
                loading={query.isPending || query.isPlaceholderData}
                columns={columns}
                data={donations}
                getRowId={(donation) => donation.id}
                onRowClick={(donation) => navigate("/donations/" + donation.id)}
                caption="Donations"
                empty={
                  pager.hasPrevious ? null : (
                    <EmptyState
                      icon={HandCoins}
                      title={hasFilters ? "No donations match these filters" : "No donations yet"}
                      description={
                        hasFilters
                          ? "Try another status or a wider date range."
                          : "Record the first donation to get started."
                      }
                      action={
                        !hasFilters && canCreate ? (
                          <Button onClick={() => setCreateOpen(true)}>
                            <Plus aria-hidden="true" />
                            New donation
                          </Button>
                        ) : null
                      }
                    />
                  )
                }
              />
              {query.isPending ? (
                <PagerSkeleton />
              ) : (
                <Pager
                  pager={pager}
                  count={donations.length}
                  pageSize={GRID_PAGE_SIZE}
                  nextCursor={query.data?.nextCursor ?? null}
                  noun="donation"
                  loading={turningPage}
                />
              )}
            </>
          )}
        </div>
      </Card>

      {canCreate && <EditDonationSheet donation={editing} onClose={() => setEditing(null)} />}
      {canCreate ? <NewDonationSheet open={createOpen} onOpenChange={setCreateOpen} /> : null}
    </>
  );
}
