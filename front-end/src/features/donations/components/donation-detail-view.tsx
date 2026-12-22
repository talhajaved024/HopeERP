"use client";

import { useState, type ReactNode } from "react";
import Link from "@/components/shell/portal-link";
import { Banknote, ChevronRight, Pencil, Plus, Undo2 } from "lucide-react";
import type { Payment } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Money } from "@/components/ui/money";
import { DetailPageSkeleton } from "@/components/page-skeletons";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { PaymentMethodName, useLookups } from "@/components/shell/lookups-context";
import { cn } from "@/lib/utils";
import { useDonation } from "@/features/donations/hooks/use-donations";
import { DonationMediaCard } from "@/features/donations/components/donation-media-card";
import { PaymentProofsCard } from "@/features/payment-proofs/payment-proofs-card";
import { CorrectPaymentDialog, EditDonationSheet, RecordPaymentDialog } from "@/features/lazy-forms";
import { ReversePaymentDialog } from "@/features/lazy-forms";
import { computeRemaining } from "@/features/payments/remaining";

function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium tracking-wide text-muted uppercase">{label}</dt>
      <dd className="text-lg font-semibold tracking-tight">{children}</dd>
      {hint ? <dd className="text-xs text-muted">{hint}</dd> : null}
    </div>
  );
}

/** One labelled value in the details grid; `wide` spans both columns. */
function Detail({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2")}>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

export function DonationDetailView({ id }: { id: string }) {
  const lookups = useLookups();
  const canRecord = useCan("payments:write");
  const canReverse = useCan("payments:reverse");
  const canEdit = useCan("donations:write");
  const canVoid = useCan("receipts:void");
  const [editing, setEditing] = useState(false);
  const [correcting, setCorrecting] = useState<Payment | null>(null);
  const query = useDonation(id);
  const [recordOpen, setRecordOpen] = useState(false);
  const [reversing, setReversing] = useState<Payment | null>(null);

  if (query.isPending) {
    return <DetailPageSkeleton second="none" />;
  }
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }

  const donation = query.data;
  const { paidPercent } = computeRemaining(donation.amount, donation.amountPaid, "");
  const outstanding = donation.status === "pending" || donation.status === "partially_paid";

  return (
    <>
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb" className="flex items-center gap-1">
            <Link
              href="/donations"
              className="rounded-sm underline-offset-4 hover:text-fg hover:underline"
            >
              Donations
            </Link>
            <ChevronRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            <span aria-current="page">
              No. <CodeText>{donation.recordNo}</CodeText>
            </span>
          </nav>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="tabular">{formatMoney(donation.amount, donation.currency)}</span>
            <StatusBadge status={donation.status} />
          </span>
        }
        description={
          <>
            From{" "}
            <Link
              href={`/donors/${donation.donorId}`}
              className="rounded-sm font-medium text-primary-text underline-offset-4 hover:underline"
            >
              {donation.donorName}
            </Link>{" "}
            <CodeText className="text-xs text-muted">{donation.donorCode}</CodeText> ·{" "}
            {formatDate(donation.donationDate)}
          </>
        }
        actions={
          <>
            {canEdit && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
            )}
            {canRecord && outstanding ? (
              <Button onClick={() => setRecordOpen(true)}>
                <Plus aria-hidden="true" />
                Record payment
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
              <Stat label="Paid">
                <Money amount={donation.amountPaid} currency={donation.currency} />
              </Stat>
              <Stat label="Remaining">
                <Money
                  amount={donation.amountRemaining}
                  currency={donation.currency}
                  muted={!outstanding}
                />
              </Stat>
              <Stat label="Allocated" hint="To projects">
                <Money amount={donation.amountAllocated} currency={donation.currency} />
              </Stat>
              <Stat label="Pledged">
                <Money amount={donation.amount} currency={donation.currency} />
              </Stat>
            </dl>
            <div>
              <div
                role="meter"
                aria-label="Share of the donation paid"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(paidPercent)}
                aria-valuetext={`${formatMoney(donation.amountPaid, donation.currency)} of ${formatMoney(donation.amount, donation.currency)} paid`}
                className="h-2 overflow-hidden rounded-full bg-border"
              >
                <span
                  className="block h-full rounded-full bg-success"
                  style={{ width: `${paidPercent}%` }}
                />
              </div>
              <p className="tabular mt-1.5 text-xs text-muted">{Math.round(paidPercent)}% paid</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 text-sm">
              <Detail label="Record No">
                <CodeText>{donation.recordNo}</CodeText>
              </Detail>
              <Detail label="Receipt">{donation.receiptNo ? <CodeText>{donation.receiptNo}</CodeText> : "Not issued"}</Detail>
              <Detail label="Payment mode">{donation.paymentMode ? lookups.statusLabel(donation.paymentMode, "payment_mode") : "—"}</Detail>
              <Detail label="Paid via">{donation.paidVia ? <PaymentMethodName code={donation.paidVia} /> : "—"}</Detail>
              {donation.projectNameLabel ? (
                <Detail label="Given for" wide>
                  {[donation.projectNameLabel, donation.projectTypeLabel].filter(Boolean).join(", ")}
                </Detail>
              ) : null}
              <Detail label="Project" wide>
                {donation.projects.length > 0 ? donation.projects.join(", ") : "Not allocated yet"}
              </Detail>
              <Detail label="Source">{donation.sourceLabel ?? "—"}</Detail>
              <Detail label="Via HopeClub number">{donation.receivedVia ? <span className="tabular">{donation.receivedVia}</span> : "—"}</Detail>
              <Detail label="Beneficiary name">{donation.beneficiaryName ?? "—"}</Detail>
              <Detail label="Reference code">{donation.referenceCode ? <CodeText>{donation.referenceCode}</CodeText> : "—"}</Detail>
              <Detail label="Representative" wide>
                {donation.recordedBy ?? "—"}
              </Detail>
            </dl>
            <dl className="flex flex-col gap-3 border-t border-border pt-4 text-sm">
              {donation.notes ? (
                <div>
                  <dt className="text-xs font-medium text-muted">Notes</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap">{donation.notes}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs font-medium text-muted">Purpose</dt>
                <dd className="mt-0.5 whitespace-pre-wrap">{donation.purpose ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted">Campaign</dt>
                <dd className="mt-0.5">{donation.campaignName ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted">Recorded</dt>
                <dd className="mt-0.5">{formatDateTime(donation.createdAt)}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card className="self-start">
          <CardHeader>
            <div>
              <CardTitle>Payments</CardTitle>
              <CardDescription>
                Reversed payments stay on record and do not count towards the total.
              </CardDescription>
            </div>
          </CardHeader>
          {canRecord && donation.receiptNo && donation.payments.some((p) => !p.isReversed) && (
            <p className="px-4 pb-3 text-sm" id="receipt-lock">
              Receipt {donation.receiptNo} shows these details.{" "}
              {canVoid ? "Void the receipt first." : "Ask someone who can void receipts."}
            </p>
          )}
          {donation.payments.length === 0 ? (
            <EmptyState
              icon={Banknote}
              title="No payments yet"
              description="This donation is a pledge until the first payment is recorded."
            />
          ) : (
            <TableContainer>
              <Table>
                <TableCaption>Payments for this donation</TableCaption>
                <TableHeader>
                  <tr>
                    <TableHead>Date</TableHead>
                    <TableHead className="hidden sm:table-cell">Method</TableHead>
                    <TableHead className="hidden md:table-cell">Reference</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-end">Amount</TableHead>
                    {canRecord || canReverse ? (
                      <TableHead className="w-12">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    ) : null}
                  </tr>
                </TableHeader>
                <TableBody>
                  {donation.payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell className="whitespace-nowrap">
                        {formatDate(payment.paymentDate)}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap sm:table-cell">
                        <PaymentMethodName code={payment.method} />
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        {payment.transactionRef ? (
                          <CodeText className="block max-w-48 truncate">
                            {payment.transactionRef}
                          </CodeText>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={payment.isReversed ? "reversed" : "received"} />
                      </TableCell>
                      <TableCell className="text-end">
                        <Money
                          amount={payment.amount}
                          currency={payment.currency}
                          className={cn(
                            "font-medium",
                            payment.isReversed && "text-muted line-through",
                          )}
                        />
                      </TableCell>
                      {canRecord || canReverse ? (
                        <TableCell className="text-end">
                          {canRecord && !payment.isReversed && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!!donation.receiptNo}
                              aria-describedby={donation.receiptNo ? "receipt-lock" : undefined}
                              onClick={() => setCorrecting(payment)}
                            >
                              Correct details
                            </Button>
                          )}
                          {canReverse && !payment.isReversed && (
                            <Button
                              variant="danger-ghost"
                              size="icon-sm"
                              aria-label={`Reverse payment of ${formatMoney(payment.amount, payment.currency)} from ${formatDate(payment.paymentDate)}`}
                              onClick={() => setReversing(payment)}
                            >
                              <Undo2 aria-hidden="true" />
                            </Button>
                          )}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4">
        <PaymentProofsCard key={donation.id} donation={donation} />
        <DonationMediaCard donationId={donation.id} canWrite={canEdit} />
      </div>

      {canEdit && <EditDonationSheet donation={editing ? donation : null} onClose={() => setEditing(false)} />}
      {canRecord && <CorrectPaymentDialog payment={correcting} onClose={() => setCorrecting(null)} />}
      {canRecord ? (
        <RecordPaymentDialog open={recordOpen} onOpenChange={setRecordOpen} donation={donation} />
      ) : null}
      {canReverse ? (
        <ReversePaymentDialog
          payment={reversing}
          donorName={donation.donorName}
          onOpenChange={(open) => !open && setReversing(null)}
        />
      ) : null}
    </>
  );
}
