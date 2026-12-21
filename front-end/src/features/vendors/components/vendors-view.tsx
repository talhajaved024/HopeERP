"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, Search, Store } from "lucide-react";
import { useQueryStates } from "nuqs";
import type { VendorListItem } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { Pager } from "@/components/pager";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import Link from "@/components/shell/portal-link";
import { useCan, useSession } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PagerSkeleton } from "@/components/ui/skeleton";
import { ToneBadge } from "@/components/ui/status-badge";
import { UserAvatar } from "@/components/ui/user-avatar";
import { VendorFormSheet } from "@/features/lazy-forms";
import { useDebouncedValue } from "@/lib/hooks";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { can } from "@/lib/rbac";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { vendorKeys, fetchVendors } from "../api";
import { vendorParams } from "../search-params";
import { imageQueryOptions } from "../use-vendors";
import { VendorDetailsStatus } from "./vendor-labels";

const desktop = { className: "hidden md:table-cell" };
const columns: ColumnDef<VendorListItem>[] = [
  {
    id: "picture",
    header: () => <span className="sr-only">Picture</span>,
    meta: { className: "w-12 pe-0" },
    cell: ({ row: { original: v } }) => (
      <UserAvatar name={v.name} url={v.photo?.thumbUrl} size="md" />
    ),
  },
  {
    id: "code",
    header: "Vendor ID",
    meta: desktop,
    cell: ({ row }) => <CodeText>{row.original.vendorCode}</CodeText>,
  },
  {
    id: "name",
    header: "Name",
    cell: ({ row: { original: v } }) => (
      <div className="flex flex-col items-start gap-1">
        <Link
          href={"/vendors/" + v.id}
          prefetch={false}
          className="rounded-sm font-medium text-primary-text underline-offset-4 hover:underline [overflow-wrap:anywhere]"
        >
          {v.name}
        </Link>
        <div className="space-y-1 md:hidden">
          <p className="text-xs">
            <CodeText>{v.vendorCode}</CodeText> · {v.projectCount}{" "}
            {v.projectCount === 1 ? "project" : "projects"}
          </p>
          <p className="text-xs tabular-nums">{v.phone}</p>
          <VendorDetailsStatus missing={v.missing} />
        </div>
        {!v.isActive && <ToneBadge label="Switched off" tone="neutral" />}
      </div>
    ),
  },
  {
    id: "phone",
    header: "Phone",
    meta: desktop,
    cell: ({ row }) => <span className="tabular-nums whitespace-nowrap">{row.original.phone}</span>,
  },
  { id: "projects", header: "Projects", meta: desktop, accessorKey: "projectCount" },
  {
    id: "details",
    header: "Details",
    meta: desktop,
    cell: ({ row }) => <VendorDetailsStatus missing={row.original.missing} />,
  },
];

export function VendorsView() {
  const allowed = can(useSession().permissions, "vendors:manage");
  const canWrite = useCan("vendors:manage");
  const [params, setParams] = useQueryStates(vendorParams, { history: "replace" });
  const [draft, setDraft] = useState("");
  const search = useDebouncedValue(draft.trim(), 250);
  const filters = { active: params.active ?? undefined, search: search || undefined };
  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const query = useQuery({
    queryKey: vendorKeys.page(filters, pager.cursor),
    queryFn: ({ signal }) => fetchVendors(filters, pager.cursor, signal),
    enabled: allowed,
    placeholderData: keepPreviousData,
    ...imageQueryOptions,
  });
  if (!allowed) return null;
  const vendors = query.data?.data ?? [];
  const filtered = !!(search || params.active);
  const setOpen = (open: boolean) => void setParams({ new: open });
  return (
    <>
      <PageHeader
        title="Vendors"
        description="Contact, identity and bank details for the people and businesses carrying out projects."
        actions={
          canWrite && (
            <Button onClick={() => setOpen(true)}>
              <Plus aria-hidden="true" />
              Add vendor
            </Button>
          )
        }
      />
      <Card>
        <div
          role="search"
          aria-label="Filter vendors"
          className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
        >
          <div className="relative min-w-44 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
            />
            <Input
              type="search"
              aria-label="Search vendors by name or ID"
              placeholder="Search by name or vendor ID"
              maxLength={100}
              autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="ps-9"
            />
          </div>
          <Select
            aria-label="Vendor status"
            value={params.active ?? ""}
            onChange={(e) =>
              void setParams({
                active:
                  e.target.value === "true" ? "true" : e.target.value === "false" ? "false" : null,
                after: null,
              })
            }
          >
            <option value="">All</option>
            <option value="true">In use</option>
            <option value="false">Switched off</option>
          </Select>
        </div>
        <div
          aria-busy={query.isFetching}
          className={query.isRefetching && !query.isPlaceholderData ? "opacity-60" : undefined}
        >
          {query.isError ? (
            <QueryError error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <>
              <DataTable
                columns={columns}
                loading={query.isPending || query.isPlaceholderData}
                data={vendors}
                getRowId={(v) => v.id}
                caption="Vendors"
                empty={
                  <EmptyState
                    icon={Store}
                    title={filtered ? "No vendors match these filters" : "No vendors yet"}
                    description={
                      filtered
                        ? "Try a different name, vendor ID or status."
                        : "Vendors will appear here once added."
                    }
                  />
                }
              />
              {query.isPending ? (
                <PagerSkeleton />
              ) : (
                <Pager
                  pager={pager}
                  count={vendors.length}
                  nextCursor={query.data?.nextCursor ?? null}
                  pageSize={GRID_PAGE_SIZE}
                  noun="vendor"
                  loading={query.isPlaceholderData}
                />
              )}
            </>
          )}
        </div>
      </Card>
      {canWrite && <VendorFormSheet open={params.new} onOpenChange={setOpen} />}
    </>
  );
}
