"use client";

import Decimal from "decimal.js";
import { Banknote, TriangleAlert } from "lucide-react";
import type { Donation } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate, formatMoney } from "@/lib/format";

/** Rows listed before "and N more": the notice must not push the form off the screen. */
const MAX_LISTED = 3;

/** What is still owed, per currency (amounts in different currencies are never added together). */
export function outstandingTotals(donations: readonly Donation[]): { currency: string; amount: string }[] {
  const byCurrency = new Map<string, Decimal>();
  for (const d of donations) {
    byCurrency.set(d.currency, (byCurrency.get(d.currency) ?? new Decimal(0)).plus(d.amountRemaining));
  }
  return [...byCurrency].map(([currency, total]) => ({ currency, amount: total.toFixed(2) }));
}

export function outstandingSummary(donations: readonly Donation[]): string {
  return outstandingTotals(donations)
    .map((t) => formatMoney(t.amount, t.currency))
    .join(" + ");
}

/**
 * Shown in the New donation form when the chosen donor still owes money on earlier donations.
 * Money that belongs to one of those is a PAYMENT, not a new donation: recording it as a new
 * donation would overstate what the donor pledged and leave the old one unpaid for ever. The
 * notice only warns and offers the right form; a genuinely new gift goes ahead as usual.
 */
export function OutstandingNotice({
  donorName,
  donations,
  onRecordPayment,
}: {
  donorName: string;
  /** The donor's donations that are not fully paid. Nothing is rendered when there are none. */
  donations: readonly Donation[];
  /** Opens the payment form for that donation; omitted for people who may not record payments. */
  onRecordPayment?: (donation: Donation) => void;
}) {
  if (donations.length === 0) return null;
  const count = donations.length;
  const listed = donations.slice(0, MAX_LISTED);

  return (
    <FormAlert
      tone="warning"
      icon={<TriangleAlert aria-hidden="true" />}
      title={`${donorName} still owes ${outstandingSummary(donations)} on ${count === 1 ? "an earlier donation" : `${count} earlier donations`}`}
    >
      <p>
        If the money you are recording is for {count === 1 ? "that donation" : "one of them"}, record it as a payment
        {onRecordPayment ? " with the button below" : " under Payments"}. Continue here only for a new gift.
      </p>
      <ul className="mt-2.5 flex flex-col gap-2" aria-label={`Unpaid donations from ${donorName}`}>
        {listed.map((donation) => (
          <li
            key={donation.id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-input border border-border bg-surface px-3 py-2 text-fg"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">
                <span className="tabular">{formatMoney(donation.amountRemaining, donation.currency)}</span> left
                <span className="font-normal text-muted"> of {formatMoney(donation.amount, donation.currency)}</span>
              </p>
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <span>{formatDate(donation.donationDate)}</span>
                <span className="max-w-48 truncate">{donation.purpose ?? "No purpose given"}</span>
                <StatusBadge status={donation.status} />
              </p>
            </div>
            {onRecordPayment ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onRecordPayment(donation)}
                aria-label={`Record a payment for the donation of ${formatDate(donation.donationDate)}, ${formatMoney(donation.amountRemaining, donation.currency)} left`}
              >
                <Banknote aria-hidden="true" />
                Record payment
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {count > MAX_LISTED ? <p className="mt-2 text-xs">and {count - MAX_LISTED} more, listed under Payments → Record payment.</p> : null}
    </FormAlert>
  );
}
