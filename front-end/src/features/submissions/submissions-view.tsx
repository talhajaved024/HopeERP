"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Inbox, Paperclip } from "lucide-react";
import { useQueryStates } from "nuqs";
import type { DonationSubmission, Paginated } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { OwnRecordsHint } from "@/components/own-records-hint";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import { useReadOnly } from "@/components/shell/session-context";
import Link from "@/components/shell/portal-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { bffGet } from "@/lib/bff-client";
import { formatDateTime, formatMoney } from "@/lib/format";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { donorName, submissionKeys, submissionPath } from "./api";
import { FormLink } from "./form-link";
import { submissionParams, parseStatus } from "./search-params";
import { SubmissionProof } from "./submission-proof";

function Amount({ submission: s }: { submission: DonationSubmission }) {
  const amount = formatMoney(s.amount, s.currency);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex min-h-7 items-center gap-1 rounded-sm font-medium whitespace-nowrap text-primary-text tabular hover:underline"
          aria-label={"View payment proof, " + amount}
        >
          <Paperclip aria-hidden="true" className="size-3.5" />
          {amount}
        </button>
      </DialogTrigger>
      <DialogContent size="xl" className="min-w-0">
        <DialogHeader>
          <DialogTitle>Payment proof</DialogTitle>
          <DialogDescription className="break-words">
            {donorName(s)} · {amount}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <SubmissionProof submission={s} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function SubmissionsView() {
  const readOnly = useReadOnly();
  const [params, setParams] = useQueryStates(submissionParams);
  const status = parseStatus(params.status);
  const pager = useCursorPager(status, params.after, (after) => void setParams({ after }));
  const { paymentMethodLabel, statuses } = useLookups();
  const query = useQuery({
    queryKey: submissionKeys.page(status, pager.cursor),
    queryFn: ({ signal }) =>
      bffGet<Paginated<DonationSubmission>>(submissionPath.page(status, pager.cursor), signal),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.data ?? [];
  const columns: ColumnDef<DonationSubmission>[] = [
    {
      header: "Donor",
      cell: ({ row: { original: s } }) => (
        <div className="flex flex-col items-start gap-1">
          <Link
            className="font-medium text-primary-text hover:underline"
            href={"/donations/submissions/" + s.id}
          >
            {donorName(s)}
          </Link>
          {s.channel === "portal" && donorName(s) !== "Donor portal" && (
            <Badge tone="info">Donor portal</Badge>
          )}
        </div>
      ),
    },
    { header: "Amount", cell: ({ row }) => <Amount submission={row.original} /> },
    {
      header: "Project",
      cell: ({ row: { original: s } }) =>
        [s.projectNameLabel, s.projectTypeLabel].filter(Boolean).join(" · ") || "—",
    },
    { header: "Paid via", cell: ({ row }) => paymentMethodLabel(row.original.payment.method) },
    {
      header: "Reference No.",
      cell: ({ row }) => <span className="font-mono">{row.original.payment.transactionRef}</span>,
    },
    { header: "Date sent", cell: ({ row }) => formatDateTime(row.original.createdAt) },
    { header: "Representative", cell: ({ row }) => row.original.representative ?? "Not assigned" },
    {
      header: "Status",
      cell: ({ row }) => <StatusBadge kind="submission_status" status={row.original.status} />,
    },
  ];
  return (
    <>
      <PageHeader
        title="Donor submissions"
        description={
          <>
            Check payments before recording donations.
            <OwnRecordsHint on="submissions" />
          </>
        }
      />
      {!readOnly && <FormLink />}
      <Card className="min-w-0">
        <div
          className="flex flex-wrap gap-1 border-b border-border p-3"
          role="group"
          aria-label="Submission status"
        >
          {[...statuses("submission_status"), { code: "all", label: "All" }].map(
            ({ code, label }) => (
              <Button
                key={code}
                className="px-2 sm:px-3.5"
                variant={status === code ? "primary" : "ghost"}
                aria-pressed={status === code}
                onClick={() => void setParams({ status: code, after: null })}
              >
                {code === "pending" ? "Waiting" : label}
              </Button>
            ),
          )}
        </div>
        {query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <div
            className={
              query.isFetching && !query.isPlaceholderData && !query.isPending
                ? "opacity-70"
                : undefined
            }
          >
            <DataTable
              columns={columns}
              data={rows}
              caption="Donor submissions"
              getRowId={(s) => s.id}
              loading={query.isPending || query.isPlaceholderData}
              empty={
                <EmptyState
                  title="No submissions"
                  description="No donations match this status."
                  icon={Inbox}
                />
              }
            />
            <Pager
              pager={pager}
              count={rows.length}
              pageSize={GRID_PAGE_SIZE}
              nextCursor={query.data?.nextCursor ?? null}
              noun="submission"
              loading={query.isPlaceholderData}
            />
          </div>
        )}
      </Card>
    </>
  );
}
