"use client";

import { useState } from "react";
import Link from "@/components/shell/portal-link";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Ban,
  Download,
  Eye,
  FileCheck2,
  LoaderCircle,
  Mail,
  MoreHorizontal,
  ReceiptText,
} from "lucide-react";
import { useQueryStates } from "nuqs";
import { WhatsappIcon } from "@/components/icons/whatsapp-icon";
import { idSchema, type Receipt } from "@hope/shared";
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
import { useLookups } from "@/components/shell/lookups-context";
import { toastProblem } from "@/lib/form-errors";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { fetchReceipt, normalizeReceiptFilters, receiptDownloadUrl } from "@/features/receipts/api";
import { IssueReceiptDialog, ReceiptPreviewDialog, ReceiptWhatsappDialog, VoidReceiptDialog } from "@/features/lazy-forms";
import { useEmailReceipt, useReceiptPage } from "@/features/receipts/hooks/use-receipts";
import { receiptSearchParams } from "@/features/receipts/search-params";
import { OwnRecordsHint } from "@/components/own-records-hint";

/**
 * The download is a redirect to a 60-second signed storage URL. Reading the receipt first goes
 * through the normal session refresh and reports a problem (voided, still generating) as a
 * toast instead of navigating the tab to an error document.
 */
async function download(receipt: Receipt): Promise<void> {
  try {
    const fresh = await fetchReceipt(receipt.id);
    if (fresh.status === "voided") throw new Error("This receipt has been voided.");
    if (!fresh.pdfReady)
      throw new Error("The PDF is still being generated. Try again in a moment.");
    window.location.assign(receiptDownloadUrl(receipt.id));
  } catch (error) {
    toastProblem(error, `Couldn't download ${receipt.receiptNo}`);
  }
}

interface RowActions {
  canVoid: boolean;
  /** Issuing and emailing receipts (hidden in a read-only view). */
  canIssue: boolean;
  onPreview: (receipt: Receipt) => void;
  onWhatsapp: (id: string) => void;
  onEmail: (receipt: Receipt) => void;
  onVoid: (receipt: Receipt) => void;
}

function buildColumns({
  canVoid,
  canIssue,
  onPreview,
  onEmail,
  onWhatsapp,
  onVoid,
}: RowActions): ColumnDef<Receipt>[] {
  return [
    {
      id: "number",
      header: "Receipt",
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => onPreview(row.original)}
          className="rounded-sm underline-offset-4 hover:text-primary-text hover:underline"
        >
          <CodeText>{row.original.receiptNo}</CodeText>
        </button>
      ),
    },
    {
      id: "donor",
      header: "Donor",
      cell: ({ row }) => (
        <div className="min-w-40">
          <Link
            href={`/donations/${row.original.donationId}`}
            className="rounded-sm font-medium text-fg underline-offset-4 hover:text-primary-text hover:underline"
          >
            {row.original.donorName}
          </Link>
          <p className="truncate text-xs text-muted">
            {row.original.donorEmail ??
              (row.original.donorHasEmail ? "Email on file" : "No email on file")}
          </p>
        </div>
      ),
    },
    {
      id: "issued",
      header: "Issued",
      meta: { className: "hidden sm:table-cell" },
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-muted">{formatDate(row.original.issuedOn)}</span>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      meta: { align: "end" },
      cell: ({ row }) => <Money amount={row.original.amount} currency={row.original.currency} />,
    },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) =>
        row.original.status !== "voided" && !row.original.pdfReady ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-muted">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
            Generating PDF
          </span>
        ) : (
          <div>
            <StatusBadge status={row.original.status} />
            {row.original.whatsappSentAt && (
              <p className="mt-1 flex max-w-44 items-center gap-1 text-xs text-muted">
                <WhatsappIcon className="size-4 shrink-0" />
                <span>Sent on WhatsApp · {formatDateTime(row.original.whatsappSentAt)}</span>
              </p>
            )}
            {row.original.voidedReason ? (
              <p
                className="mt-0.5 max-w-52 truncate text-xs text-muted"
                title={row.original.voidedReason}
              >
                {row.original.voidedReason}
              </p>
            ) : null}
          </div>
        ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "end", className: "w-12" },
      cell: ({ row }) => {
        const receipt = row.original;
        const reason = receipt.status === "voided" ? "This receipt has been voided."
          : !receipt.pdfReady ? "The PDF is still being generated."
          : !receipt.donorHasPhone ? "No phone number on file." : null;
        const usable = receipt.status !== "voided" && receipt.pdfReady;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${receipt.receiptNo}`}
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => onPreview(receipt)}>
                <Eye aria-hidden="true" />
                Preview
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!usable} onSelect={() => void download(receipt)}>
                <Download aria-hidden="true" />
                Download PDF
              </DropdownMenuItem>
              {canIssue ? (
                <DropdownMenuItem
                  disabled={!usable || !receipt.donorHasEmail}
                  onSelect={() => onEmail(receipt)}
                >
                  <Mail aria-hidden="true" />
                  {receipt.status === "emailed" ? "Email again" : "Email to donor"}
                </DropdownMenuItem>
              ) : null}
              {canIssue && (
                <DropdownMenuItem disabled={!!reason} onSelect={() => onWhatsapp(receipt.id)}>
                  <WhatsappIcon />
                  <span>
                    {receipt.whatsappSentAt ? "Send on WhatsApp again" : "Send on WhatsApp"}
                    {reason && <span className="block text-xs">{reason}</span>}
                  </span>
                </DropdownMenuItem>
              )}
              {canVoid && receipt.status !== "voided" ? (
                <DropdownMenuItem tone="danger" onSelect={() => onVoid(receipt)}>
                  <Ban aria-hidden="true" />
                  Void
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];
}

export function ReceiptsView() {
  const canVoid = useCan("receipts:void");
  const canIssue = useCan("receipts:issue");
  const { statuses } = useLookups();
  const [params, setParams] = useQueryStates(receiptSearchParams, {
    shallow: true,
    history: "replace",
  });
  const filters = normalizeReceiptFilters({ status: params.status, donationId: params.donationId });

  const [previewing, setPreviewing] = useState<Receipt | null>(null);
  const [voiding, setVoiding] = useState<Receipt | null>(null);
  const issueOpen = params.new;
  const setIssueOpen = (open: boolean) => void setParams({ new: open ? true : null });

  const email = useEmailReceipt();
  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const query = useReceiptPage(filters, pager.cursor);
  const receipts = query.data?.data ?? [];
  const turningPage = query.isFetching && query.isPlaceholderData;
  const refreshing = query.isFetching && !query.isPending && !query.isPlaceholderData;
  const hasFilters = Boolean(filters.status || filters.donationId);

  const columns = buildColumns({
    canVoid,
    canIssue,
    onPreview: setPreviewing,
    onWhatsapp: (id) => void setParams({ whatsapp: id }),
    onVoid: setVoiding,
    onEmail: (receipt) =>
      email.mutate(
        { id: receipt.id, receiptNo: receipt.receiptNo },
        { onError: (error) => toastProblem(error, `Couldn't email ${receipt.receiptNo}`) },
      ),
  });

  const issueButton = canIssue ? (
    <Button onClick={() => setIssueOpen(true)}>
      <FileCheck2 aria-hidden="true" />
      Issue receipt
    </Button>
  ) : null;

  return (
    <>
      <PageHeader
        title="Receipts"
        description={<>Numbered donation receipts. {canVoid ? "A wrong receipt can be voided and reissued." : "If a receipt is wrong, ask someone who can void receipts."}<OwnRecordsHint on="money" /></>}
        actions={
          <>
            <ExportMenu resource="receipts" filters={{ ...filters }} />
            {issueButton}
          </>
        }
      />

      <Card>
        <div
          className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
          role="search"
          aria-label="Filter receipts"
        >
          <div className="w-full sm:w-48">
            <Select
              value={params.status}
              onChange={(event) => void setParams({ status: event.target.value || null })}
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              {statuses("receipt_status").map(({ code: status, label }) => (
                <option key={status} value={status}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          {filters.donationId ? (
            <Button variant="ghost" size="sm" onClick={() => void setParams({ donationId: null })}>
              Showing one donation · show all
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
                data={receipts}
                getRowId={(receipt) => receipt.id}
                caption="Receipts"
                empty={
                  pager.hasPrevious ? null : (
                    <EmptyState
                      icon={ReceiptText}
                      title={hasFilters ? "No receipts match these filters" : "No receipts yet"}
                      description={
                        hasFilters
                          ? "Try another status."
                          : "Issue a receipt once a donation has a recorded payment."
                      }
                      action={hasFilters ? null : issueButton}
                    />
                  )
                }
              />
              {query.isPending ? (
                <PagerSkeleton />
              ) : (
                <Pager
                  pager={pager}
                  count={receipts.length}
                  pageSize={GRID_PAGE_SIZE}
                  nextCursor={query.data?.nextCursor ?? null}
                  noun="receipt"
                  loading={turningPage}
                />
              )}
            </>
          )}
        </div>
      </Card>

      {canIssue ? <IssueReceiptDialog open={issueOpen} onOpenChange={setIssueOpen} /> : null}
      {canIssue && params.whatsapp && idSchema.safeParse(params.whatsapp).success && (
        <ReceiptWhatsappDialog
          key={params.whatsapp}
          receiptId={params.whatsapp}
          receipt={receipts.find((row) => row.id === params.whatsapp)}
          onClose={() => void setParams({ whatsapp: null })}
        />
      )}
      <ReceiptPreviewDialog
        receipt={previewing}
        onOpenChange={(open) => !open && setPreviewing(null)}
      />
      {canVoid ? (
        <VoidReceiptDialog receipt={voiding} onOpenChange={(open) => !open && setVoiding(null)} />
      ) : null}
    </>
  );
}
