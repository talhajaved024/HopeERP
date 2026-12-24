"use client";

import { TextTooltip } from "@/components/ui/tooltip";
import { useState } from "react";
import Link from "@/components/shell/portal-link";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Pencil, Search, Trash2, UserPlus, Users, X } from "lucide-react";
import { useQueryStates } from "nuqs";
import type { Donor } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { Pager } from "@/components/pager";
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
import { SearchInput, Input } from "@/components/ui/input";
import { PagerSkeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { useDebouncedCallback } from "@/lib/hooks";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { cn } from "@/lib/utils";
import { normalizeDonorFilters, SEARCH_DEBOUNCE_MS } from "@/features/donors/api";
import { DeleteDonorDialog } from "@/features/donors/components/delete-donor-dialog";
import { DonorFormSheet } from "@/features/lazy-forms";
import { useDonorPage } from "@/features/donors/hooks/use-donors";
import { donorSearchParams } from "@/features/donors/search-params";
import { PortalRequestsLink } from "./portal-requests-link";
import { OwnRecordsHint } from "@/components/own-records-hint";

/** Distinguish empty contacts from contacts outside the caller's scope. */
function NoContact({ mine }: { mine: boolean }) {
  return mine ? <>—</> : <TextTooltip label="Your access does not include this donor’s contact details.">Hidden</TextTooltip>;
}

function buildColumns(
  canWrite: boolean,
  canRemove: boolean,
  onEdit: (d: Donor) => void,
  onDelete: (d: Donor) => void,
): ColumnDef<Donor>[] {
  const columns: ColumnDef<Donor>[] = [
    {
      id: "code",
      header: "Code",
      cell: ({ row }) => <CodeText>{row.original.donorCode}</CodeText>,
    },
    {
      id: "name",
      header: "Donor",
      cell: ({ row }) => (
        <div className="min-w-40">
          <Link
            href={`/donors/${row.original.id}`}
            className="rounded-sm font-medium text-fg underline-offset-4 hover:text-primary-text hover:underline"
          >
            {row.original.fullName}
          </Link>
          <p className="truncate text-xs text-muted md:hidden">
            {row.original.email ?? row.original.phone ?? ""}
          </p>
        </div>
      ),
    },
    {
      id: "email",
      header: "Email",
      meta: { className: "hidden md:table-cell" },
      cell: ({ row }) => (
        <span className="text-muted">
          {row.original.email ?? <NoContact mine={row.original.mine} />}
        </span>
      ),
    },
    {
      id: "phone",
      header: "Phone",
      meta: { className: "hidden lg:table-cell" },
      cell: ({ row }) => (
        <span className="tabular whitespace-nowrap text-muted">
          {row.original.phone ?? <NoContact mine={row.original.mine} />}
        </span>
      ),
    },
    {
      id: "location",
      header: "Location",
      meta: { className: "hidden sm:table-cell" },
      cell: ({ row }) => {
        const parts = [row.original.city, row.original.country].filter(Boolean);
        return (
          <span className="whitespace-nowrap">{parts.length > 0 ? parts.join(", ") : "—"}</span>
        );
      },
    },
    {
      id: "created",
      header: "Added",
      meta: { className: "hidden xl:table-cell" },
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-muted">{formatDate(row.original.createdAt)}</span>
      ),
    },
  ];

  if (canWrite) {
    columns.push({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "end", className: "w-12" },
      // The API includes shared records in the caller's scope.
      cell: ({ row }) =>
        row.original.mine ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${row.original.fullName}`}
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => onEdit(row.original)}>
                <Pencil aria-hidden="true" />
                Edit
              </DropdownMenuItem>
              {canRemove && (
                <DropdownMenuItem tone="danger" onSelect={() => onDelete(row.original)}>
                  <Trash2 aria-hidden="true" />
                  Remove
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null,
    });
  }
  return columns;
}

export function DonorsView() {
  const canWrite = useCan("donors:write");
  const canRemove = useCan("records:remove");
  const [params, setParams] = useQueryStates(donorSearchParams, {
    shallow: true,
    history: "replace",
  });
  const filters = normalizeDonorFilters({
    search: params.q,
    country: params.country,
    city: params.city,
  });

  // Text typed in the boxes; the URL (and therefore the query) follows 250 ms later.
  const [draft, setDraft] = useState({ q: params.q, country: params.country, city: params.city });
  const commit = useDebouncedCallback((next: typeof draft) => {
    void setParams({ q: next.q || null, country: next.country || null, city: next.city || null });
  }, SEARCH_DEBOUNCE_MS);
  const change = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    commit(next);
  };
  const hasFilters = Boolean(draft.q || draft.country || draft.city);

  const [editing, setEditing] = useState<Donor | null>(null);
  const [deleting, setDeleting] = useState<Donor | null>(null);
  const createOpen = canWrite && params.new;
  const setCreateOpen = (open: boolean) => void setParams({ new: open ? true : null });

  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const query = useDonorPage(filters, pager.cursor);
  const donors = query.data?.data ?? [];
  const columns = buildColumns(canWrite, canRemove, setEditing, setDeleting);
  const turningPage = query.isFetching && query.isPlaceholderData;
  const refreshing = query.isFetching && !query.isPending && !query.isPlaceholderData;

  return (
    <>
      <PageHeader
        title="Donors"
        description={<>People and organisations who give to HOPE Club.<OwnRecordsHint on="donors" /></>}
        actions={
          <>
            {canWrite && <PortalRequestsLink />}
            <ExportMenu resource="donors" filters={{ ...filters }} />
            {canWrite ? (
              <Button onClick={() => setCreateOpen(true)}>
                <UserPlus aria-hidden="true" />
                New donor
              </Button>
            ) : null}
          </>
        }
      />

      <Card>
        <div
          className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
          role="search"
          aria-label="Filter donors"
        >
          <div className="relative min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <SearchInput
              value={draft.q}
              onChange={next => change({ q: next })}
              // Email and phone are stored encrypted: they match only when typed in full.
              placeholder="Name, code, or a full email / phone number"
              aria-label="Search donors by name, code, or a full email address or phone number"
              maxLength={100}
              className="ps-9"
            />
          </div>
          <Input
            value={draft.city}
            onChange={(event) => change({ city: event.target.value })}
            placeholder="City"
            aria-label="Filter by city"
            maxLength={120}
            className="w-full sm:w-40"
          />
          <Input
            value={draft.country}
            onChange={(event) =>
              change({ country: event.target.value.toUpperCase().replace(/[^A-Z]/g, "") })
            }
            placeholder="Country (PK)"
            aria-label="Filter by 2-letter country code"
            maxLength={2}
            className="w-full sm:w-32"
          />
          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => change({ q: "", country: "", city: "" })}
            >
              <X aria-hidden="true" />
              Clear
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
                data={donors}
                getRowId={(donor) => donor.id}
                caption="Donors"
                empty={
                  pager.hasPrevious ? null : (
                    <EmptyState
                      icon={Users}
                      title={hasFilters ? "No donors match these filters" : "No donors yet"}
                      description={
                        hasFilters
                          ? "Try a different spelling, or clear the filters."
                          : "Add the first donor to start recording donations."
                      }
                      action={
                        !hasFilters && canWrite ? (
                          <Button onClick={() => setCreateOpen(true)}>
                            <UserPlus aria-hidden="true" />
                            New donor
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
                  count={donors.length}
                  pageSize={GRID_PAGE_SIZE}
                  nextCursor={query.data?.nextCursor ?? null}
                  noun="donor"
                  loading={turningPage}
                />
              )}
            </>
          )}
        </div>
      </Card>

      {canWrite ? (
        <>
          <DonorFormSheet open={createOpen} onOpenChange={setCreateOpen} />
          <DonorFormSheet
            open={editing !== null}
            onOpenChange={(open) => !open && setEditing(null)}
            donor={editing}
          />
          {canRemove && (
            <DeleteDonorDialog donor={deleting} onOpenChange={(open) => !open && setDeleting(null)} />
          )}
        </>
      ) : null}
    </>
  );
}
