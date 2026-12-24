"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Inbox } from "lucide-react";
import { useQueryStates } from "nuqs";
import type { DonorLinkRequest } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import Link from "@/components/shell/portal-link";
import { Card } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDateTime } from "@/lib/format";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { requestPageOptions } from "../api";
import { requestParams, requestStatus } from "../search-params";

const columns: ColumnDef<DonorLinkRequest>[] = [
  {
    header: "Donor",
    cell: ({ row: { original: r } }) => (
      <Link className="font-medium text-primary-text hover:underline" href={`/donors/${r.donorId}`}>
        {r.donorName} <CodeText>{r.donorCode}</CodeText>
      </Link>
    ),
  },
  {
    header: "Requested by",
    cell: ({ row: { original: r } }) => (
      <>
        {r.requestedName}
        <p className="text-xs text-muted">{r.requestedEmail}</p>
      </>
    ),
  },
  { header: "Requested", cell: ({ row }) => formatDateTime(row.original.createdAt) },
  { header: "Status", cell: ({ row }) => <StatusBadge kind="donor_link_status" status={row.original.status} /> },
  { header: "Decided by", cell: ({ row }) => row.original.decidedByName ?? "—" },
];

export function PortalRequestsView() {
  const [params, setParams] = useQueryStates(requestParams);
  const status = requestStatus(params.status);
  const options = useLookups().statuses("donor_link_status");
  const pager = useCursorPager(status, params.after, (after) => void setParams({ after }));
  const query = useQuery({ ...requestPageOptions(status, pager.cursor), placeholderData: keepPreviousData });
  const rows = query.data?.data ?? [];
  return (
    <>
      <PageHeader
        title="Portal requests"
        description="Open a donor record to confirm or reject a request."
        eyebrow={
          <Link href="/donors" className="hover:underline">
            Donors
          </Link>
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-4 text-sm">
          <label htmlFor="request-status">Status</label>
          <Select id="request-status" value={status} onChange={next => void setParams({ status: next, after: null })}>
            <option value="all">All statuses</option>
            {options.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        {query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <div className={query.isFetching && !query.isPlaceholderData && !query.isPending ? "opacity-70" : undefined}>
            <DataTable
              columns={columns}
              data={rows}
              caption="Portal requests"
              getRowId={(row) => row.id}
              loading={query.isPending || query.isPlaceholderData}
              empty={
                <EmptyState title="No portal requests" description="No requests match this status." icon={Inbox} />
              }
            />
            <Pager
              pager={pager}
              count={rows.length}
              pageSize={GRID_PAGE_SIZE}
              nextCursor={query.data?.nextCursor ?? null}
              noun="request"
              loading={query.isPlaceholderData}
            />
          </div>
        )}
      </Card>
    </>
  );
}
