"use client";

import { DatePicker } from "@/components/ui/date-picker";
import { useState } from "react";
import Link from "@/components/shell/portal-link";
import type { ColumnDef } from "@tanstack/react-table";
import { Banknote, CalendarRange, ExternalLink, MoreHorizontal, Pencil, Plus, Undo2, X } from "lucide-react";
import { useQueryStates } from "nuqs";
import type { PaymentListItem } from "@hope/shared";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Money } from "@/components/ui/money";
import { Select } from "@/components/ui/select";
import { PagerSkeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { ANY_DATE, currentMonthRange, dateParam, resolveDateRange } from "@/lib/date-range";
import { formatDate } from "@/lib/format";
import { PaymentMethodName, useLookups } from "@/components/shell/lookups-context";
import { cn } from "@/lib/utils";
import { normalizePaymentFilters } from "@/features/payments/api";
import { CorrectPaymentDialog, RecordPaymentDialog } from "@/features/lazy-forms";
import { ReversePaymentDialog } from "@/features/lazy-forms";
import { usePaymentPage } from "@/features/payments/hooks/use-payments";
import { paymentSearchParams } from "@/features/payments/search-params";
import { OwnRecordsHint } from "@/components/own-records-hint";

function buildColumns(
  onCorrect: ((p: PaymentListItem) => void) | null,
  canReverse: boolean,
  onReverse: (p: PaymentListItem) => void,
): ColumnDef<PaymentListItem>[] {
  return [
    {
      id: "date",
      header: "Date",
      cell: ({ row }) => (
        <span className="whitespace-nowrap">{formatDate(row.original.paymentDate)}</span>
      ),
    },
    {
      id: "donor",
      header: "Donor",
      cell: ({ row }) => (
        <div className="min-w-36">
          <Link
            href={`/donors/${row.original.donorId}`}
            className="rounded-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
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
      id: "method",
      header: "Method",
      meta: { className: "hidden sm:table-cell" },
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          <PaymentMethodName code={row.original.method} />
        </span>
      ),
    },
    {
      id: "reference",
      header: "Reference",
      meta: { className: "hidden lg:table-cell" },
      cell: ({ row }) =>
        row.original.transactionRef ? (
          <CodeText className="block max-w-56 truncate">{row.original.transactionRef}</CodeText>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      meta: { className: "hidden md:table-cell" },
      cell: ({ row }) => <StatusBadge status={row.original.isReversed ? "reversed" : "received"} />,
    },
    {
      id: "amount",
      header: "Amount",
      meta: { align: "end" },
      cell: ({ row }) => (
        <div className="flex flex-col items-end gap-1">
          <Money
            amount={row.original.amount}
            currency={row.original.currency}
            className={cn("font-medium", row.original.isReversed && "text-muted line-through")}
          />
          {row.original.isReversed ? <StatusBadge status="reversed" className="md:hidden" /> : null}
        </div>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "end", className: "w-12" },
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Actions for payment from ${row.original.donorName}`}
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem asChild>
              <Link href={`/donations/${row.original.donationId}`}>
                <ExternalLink aria-hidden="true" />
                View donation
              </Link>
            </DropdownMenuItem>
            {onCorrect && !row.original.isReversed && (
              <DropdownMenuItem onSelect={() => onCorrect(row.original)}>
                <Pencil aria-hidden="true" />
                Correct details
              </DropdownMenuItem>
            )}
            {canReverse && !row.original.isReversed ? (
              <DropdownMenuItem tone="danger" onSelect={() => onReverse(row.original)}>
                <Undo2 aria-hidden="true" />
                Reverse payment
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
}

export function PaymentsView() {
  const { paymentMethods } = useLookups();
  const canRecord = useCan("payments:write");
  const canReverse = useCan("payments:reverse");
  const [params, setParams] = useQueryStates(paymentSearchParams, {
    shallow: true,
    history: "replace",
  });
  // No dates in the URL means the current month; an emptied field means no limit on that side.
  const range = resolveDateRange(params.from, params.to);
  const month = currentMonthRange();
  const filters = normalizePaymentFilters({
    method: params.method,
    from: range.from,
    to: range.to,
  });
  const hasFilters = Boolean(filters.method || filters.from || filters.to);
  const changed = Boolean(filters.method) || !range.isDefault;

  const [correcting, setCorrecting] = useState<PaymentListItem | null>(null);
  const [reversing, setReversing] = useState<PaymentListItem | null>(null);
  const recordOpen = canRecord && params.new;
  const setRecordOpen = (open: boolean) => void setParams({ new: open ? true : null });

  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const query = usePaymentPage(filters, pager.cursor);
  const payments = query.data?.data ?? [];
  const columns = buildColumns(canRecord ? setCorrecting : null, canReverse, setReversing);
  const turningPage = query.isFetching && query.isPlaceholderData;
  const refreshing = query.isFetching && !query.isPending && !query.isPlaceholderData;

  return (
    <>
      <PageHeader
        title="Payments"
        description={<>Money received against donations. Payments are reversed, never deleted.<OwnRecordsHint on="money" /></>}
        actions={
          <>
            <ExportMenu resource="payments" filters={{ ...filters }} />
            {canRecord ? (
              <Button onClick={() => setRecordOpen(true)}>
                <Plus aria-hidden="true" />
                Record payment
              </Button>
            ) : null}
          </>
        }
      />

      <Card>
        <div
          className="flex flex-wrap items-end gap-3 border-b border-border p-3 sm:p-4"
          role="search"
          aria-label="Filter payments"
        >
          <div className="flex w-full flex-col gap-1 text-xs font-medium text-muted sm:w-48">
            <label htmlFor="filter-method">Method</label>
            <Select id="filter-method"
              value={filters.method}
              onChange={next => void setParams({ method: next || null })}
            >
              <option value="">All methods</option>
              {paymentMethods.map((method) => (
                <option key={method.code} value={method.code}>
                  {method.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted sm:w-40 sm:flex-none">
            <label htmlFor="filter-from">From</label>
            <DatePicker id="filter-from"
              value={filters.from}
              max={filters.to || undefined}
              onChange={next => void setParams({ from: dateParam(next, month.from) })}
            />
          </div>
          <div className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted sm:w-40 sm:flex-none">
            <label htmlFor="filter-to">To</label>
            <DatePicker id="filter-to"
              value={filters.to}
              min={filters.from || undefined}
              onChange={next => void setParams({ to: dateParam(next, month.to) })}
            />
          </div>
          {filters.from || filters.to ? (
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
              onClick={() => void setParams({ method: null, from: null, to: null })}
            >
              <X aria-hidden="true" />
              Reset to this month
            </Button>
          ) : null}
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
                data={payments}
                getRowId={(payment) => payment.id}
                caption="Payments"
                empty={
                  pager.hasPrevious ? null : (
                    <EmptyState
                      icon={Banknote}
                      title={
                        hasFilters ? "No payments match these filters" : "No payments recorded yet"
                      }
                      description={
                        hasFilters
                          ? "Widen the date range or clear the filters."
                          : "Payments appear here as soon as they are recorded."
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
                  count={payments.length}
                  pageSize={GRID_PAGE_SIZE}
                  nextCursor={query.data?.nextCursor ?? null}
                  noun="payment"
                  loading={turningPage}
                />
              )}
            </>
          )}
        </div>
      </Card>

      {canRecord && <CorrectPaymentDialog payment={correcting} onClose={() => setCorrecting(null)} />}
      {canRecord ? <RecordPaymentDialog open={recordOpen} onOpenChange={setRecordOpen} /> : null}
      {canReverse ? (
        <ReversePaymentDialog
          payment={reversing}
          donorName={reversing?.donorName}
          onOpenChange={(open) => !open && setReversing(null)}
        />
      ) : null}
    </>
  );
}
