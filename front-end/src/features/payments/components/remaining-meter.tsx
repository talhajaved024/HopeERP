"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { Money } from "@/components/ui/money";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { computeRemaining } from "@/features/payments/remaining";

interface RemainingMeterProps {
  /** Donation total, decimal string. */
  amount: string;
  /** Already paid, decimal string. */
  amountPaid: string;
  currency: string;
  /** Raw text of the amount field. */
  entered: string;
  className?: string;
}

/** Live "remaining after this payment" meter (amount − paid − entered), decimal-exact. */
export function RemainingMeter({ amount, amountPaid, currency, entered, className }: RemainingMeterProps) {
  const state = computeRemaining(amount, amountPaid, entered);
  const filled = Math.min(100, state.paidPercent + state.entryPercent);

  return (
    <div className={cn("rounded-input border border-border bg-muted/50 p-3", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
        <span className="text-muted">Remaining after this payment</span>
        <span
          data-testid="remaining-amount"
          className={cn(
            "tabular text-base font-semibold",
            state.exceeds && "tone-danger text-[color-mix(in_oklab,var(--tone)_62%,var(--text))]",
          )}
        >
          {formatMoney(state.remaining, currency)}
        </span>
      </div>

      <div
        role="meter"
        aria-label="Share of the donation paid, including this payment"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(filled)}
        aria-valuetext={`${formatMoney(state.remaining, currency)} remaining of ${formatMoney(amount, currency)}`}
        className="mt-2.5 flex h-2 w-full overflow-hidden rounded-full bg-border"
      >
        <span className="h-full bg-success transition-[width] duration-200" style={{ width: `${state.paidPercent}%` }} />
        <span
          className={cn("h-full transition-[width] duration-200", state.exceeds ? "bg-danger" : "bg-primary")}
          style={{ width: `${state.entryPercent}%` }}
        />
      </div>

      <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <div className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-success" />
          <dt>Paid so far</dt>
          <dd>
            <Money amount={amountPaid} currency={currency} className="text-fg" />
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("size-2 rounded-full", state.exceeds ? "bg-danger" : "bg-primary")} />
          <dt>Outstanding now</dt>
          <dd>
            <Money amount={state.outstanding} currency={currency} className="text-fg" />
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt>Donation</dt>
          <dd>
            <Money amount={amount} currency={currency} className="text-fg" />
          </dd>
        </div>
      </dl>

      {state.exceeds ? (
        <p role="alert" className="tone-danger mt-2.5 flex items-start gap-1.5 text-xs font-medium text-[color-mix(in_oklab,var(--tone)_62%,var(--text))]">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          This is more than the outstanding balance of {formatMoney(state.outstanding, currency)}.
        </p>
      ) : state.settles ? (
        <p className="tone-success mt-2.5 flex items-start gap-1.5 text-xs font-medium text-[color-mix(in_oklab,var(--tone)_58%,var(--text))]">
          <CircleCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          This payment settles the donation in full.
        </p>
      ) : null}
    </div>
  );
}
