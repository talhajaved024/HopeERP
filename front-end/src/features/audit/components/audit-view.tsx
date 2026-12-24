"use client";

import { DatePicker } from "@/components/ui/date-picker";
import { SearchableSelect } from "@/components/ui/combobox";
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarRange, ScrollText, X } from "lucide-react";
import { useQueryStates } from "nuqs";
import type { AuditEntry, Paginated } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { Pager } from "@/components/pager";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { ToneBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { PagerSkeleton } from "@/components/ui/skeleton";
import { bffGet } from "@/lib/bff-client";
import { ANY_DATE, dateParam } from "@/lib/date-range";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useLookups } from "@/components/shell/lookups-context";
import {
  auditKey,
  auditPath,
  auditSearchParams,
  resolveAuditFilters,
  type AuditFilters,
} from "@/features/audit/api";
import { diffSnapshots, summarizeChange } from "@/features/audit/diff";

/** Audit action names and tones come from the database (status_labels, kind audit_action). */
function useActionLabel(): (action: string) => string {
  const { statusLabel } = useLookups();
  return (action) => statusLabel(action.toLowerCase(), "audit_action");
}

function ActionBadge({ action }: { action: string }) {
  const { label, tone } = useLookups().status(action.toLowerCase(), "audit_action");
  return <ToneBadge tone={tone} label={label} />;
}

function EntryDialog({ entry, onClose }: { entry: AuditEntry | null; onClose: () => void }) {
  const actionLabel = useActionLabel();
  const rows = entry ? diffSnapshots(entry.oldData, entry.newData) : [];
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        {entry ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {actionLabel(entry.action)}
                {entry.tableName ? ` · ${entry.tableName}` : ""}
              </DialogTitle>
              <DialogDescription>
                {formatDateTime(entry.occurredAt)} · {entry.actorName ?? "System"}
                {entry.onBehalfOfId
                  ? ` (acting as ${entry.onBehalfOfName ?? "a removed user"})`
                  : ""}
                {entry.ipAddress ? ` · ${entry.ipAddress}` : ""}
                {entry.recordId ? (
                  <>
                    {" "}
                    · record <CodeText className="text-xs">{entry.recordId}</CodeText>
                  </>
                ) : null}
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="pb-6">
              {rows.length === 0 ? (
                <p className="text-sm text-muted">This event carries no record data.</p>
              ) : (
                <table className="w-full table-fixed text-sm">
                  <caption className="sr-only">Field values before and after</caption>
                  <thead>
                    <tr className="text-start text-xs text-muted">
                      <th scope="col" className="w-1/4 py-1.5 text-start font-medium">
                        Field
                      </th>
                      <th scope="col" className="py-1.5 text-start font-medium">
                        Before
                      </th>
                      <th scope="col" className="py-1.5 text-start font-medium">
                        After
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr
                        key={row.field}
                        className={cn(
                          "border-t border-border align-top",
                          row.changed && "bg-muted/60",
                        )}
                      >
                        <th
                          scope="row"
                          className="py-1.5 pe-2 text-start font-mono text-xs font-normal break-words"
                        >
                          {row.field}
                          {row.changed ? <span className="sr-only"> (changed)</span> : null}
                        </th>
                        <td
                          className={cn(
                            "py-1.5 pe-2 font-mono text-xs break-words",
                            row.changed &&
                              row.before !== null &&
                              "tone-danger text-[color-mix(in_oklab,var(--tone)_62%,var(--text))]",
                          )}
                        >
                          {row.before ?? <span className="text-muted">—</span>}
                        </td>
                        <td
                          className={cn(
                            "py-1.5 font-mono text-xs break-words",
                            row.changed &&
                              row.after !== null &&
                              "tone-success text-[color-mix(in_oklab,var(--tone)_58%,var(--text))]",
                          )}
                        >
                          {row.after ?? <span className="text-muted">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DialogBody>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function buildColumns(
  onOpen: (entry: AuditEntry) => void,
  actionLabel: (action: string) => string,
): ColumnDef<AuditEntry>[] {
  return [
    {
      id: "when",
      header: "When",
      cell: ({ row }) => (
        <span className="tabular whitespace-nowrap text-muted">
          {formatDateTime(row.original.occurredAt)}
        </span>
      ),
    },
    {
      id: "who",
      header: "Who",
      cell: ({ row }) => (
        <div className="min-w-32">
          <span className="font-medium">{row.original.actorName ?? "System"}</span>
          {row.original.onBehalfOfId ? (
            <p className="text-xs text-muted">
              acting as {row.original.onBehalfOfName ?? "a removed user"}
            </p>
          ) : null}
          {row.original.ipAddress ? (
            <p className="tabular text-xs text-muted">{row.original.ipAddress}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: "action",
      header: "Action",
      cell: ({ row }) => <ActionBadge action={row.original.action} />,
    },
    {
      id: "what",
      header: "Record",
      meta: { className: "hidden sm:table-cell" },
      cell: ({ row }) => (
        <div className="min-w-40">
          <span>{row.original.tableName ?? "—"}</span>
          <p className="max-w-72 truncate text-xs text-muted">
            {summarizeChange(row.original.oldData, row.original.newData)}
          </p>
        </div>
      ),
    },
    {
      id: "open",
      header: () => <span className="sr-only">Details</span>,
      meta: { align: "end", className: "w-24" },
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onOpen(row.original)}
          aria-label={`Details of ${actionLabel(row.original.action)} at ${formatDateTime(row.original.occurredAt)}`}
        >
          Details
        </Button>
      ),
    },
  ];
}

/** One page of the audit log (`GRID_PAGE_SIZE` entries from `cursor`). */
export function useAuditPage(filters: AuditFilters, cursor: string | null) {
  return useQuery({
    queryKey: auditKey(filters, cursor),
    queryFn: ({ signal }) => bffGet<Paginated<AuditEntry>>(auditPath(filters, cursor), signal),
    placeholderData: keepPreviousData,
  });
}

/** Append-only change log: who did what, when, from where (docs/01-frontend.md §4, `/admin/audit`). */
export function AuditView() {
  const [params, setParams] = useQueryStates(auditSearchParams, {
    shallow: true,
    history: "replace",
  });
  // No dates in the URL means the current month; an emptied field means no limit on that side.
  const { filters, month, isDefaultRange } = resolveAuditFilters(params);
  const hasFilters = Object.values(filters).some(Boolean);
  const changed = Boolean(filters.table || filters.action || filters.recordId) || !isDefaultRange;
  const [viewing, setViewing] = useState<AuditEntry | null>(null);

  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const query = useAuditPage(filters, pager.cursor);
  const entries = query.data?.data ?? [];
  const turningPage = query.isFetching && query.isPlaceholderData;
  const refreshing = query.isFetching && !query.isPending && !query.isPlaceholderData;
  const actionLabel = useActionLabel();
  const { statuses } = useLookups();
  const columns = buildColumns(setViewing, actionLabel);

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every change to donors, donations, payments, projects, allocations, receipts and users, plus sign-in events. It cannot be edited."
      />

      <Card>
        <div
          className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
          role="search"
          aria-label="Filter the audit log"
        >
          <div className="w-full sm:w-48">
            <Select
              value={params.table}
              onChange={next => void setParams({ table: next || null })}
              aria-label="Filter by table"
            >
              <option value="">All records</option>
              {statuses("audit_table").map((table) => (
                <option key={table.code} value={table.code}>
                  {table.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-40">
            <SearchableSelect
              value={params.action}
              onChange={(next) => void setParams({ action: next || null })}
              aria-label="Filter by action"
            >
              <option value="">All actions</option>
              {statuses("audit_action").map((action) => (
                <option key={action.code} value={action.code.toUpperCase()}>
                  {action.label}
                </option>
              ))}
            </SearchableSelect>
          </div>
          <div className="flex items-center gap-2 text-sm text-muted">
            <label htmlFor="filter-from">From</label>
            <DatePicker id="filter-from"
              value={filters.from}
              max={filters.to || undefined}
              onChange={next => void setParams({ from: dateParam(next, month.from) })}
              className="w-40"
            />
          </div>
          <div className="flex items-center gap-2 text-sm text-muted">
            <label htmlFor="filter-to">To</label>
            <DatePicker id="filter-to"
              value={filters.to}
              min={filters.from || undefined}
              onChange={next => void setParams({ to: dateParam(next, month.to) })}
              className="w-40"
            />
          </div>
          {filters.from || filters.to ? (
            <Button
              variant="ghost"
              size="sm"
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
              onClick={() =>
                void setParams({ table: null, action: null, from: null, to: null, recordId: null })
              }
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
                data={entries}
                getRowId={(entry) => String(entry.id)}
                caption="Audit log"
                empty={
                  pager.hasPrevious ? null : (
                    <EmptyState
                      icon={ScrollText}
                      title={hasFilters ? "No entries match these filters" : "No entries yet"}
                      description={
                        hasFilters ? "Try a wider date range or clear the filters." : undefined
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
                  count={entries.length}
                  pageSize={GRID_PAGE_SIZE}
                  nextCursor={query.data?.nextCursor ?? null}
                  noun="event"
                  loading={turningPage}
                />
              )}
            </>
          )}
        </div>
      </Card>

      <EntryDialog entry={viewing} onClose={() => setViewing(null)} />
    </>
  );
}
