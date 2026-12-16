import { Money } from "@/components/ui/money";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { computeFunding } from "@/features/projects/funding";

interface FundingBarProps {
  allocated: string;
  estimatedCost: string | null;
  currency: string;
  /** Compact = bar and one line of text (table rows, board cards). */
  compact?: boolean;
  className?: string;
}

/** Allocated vs. estimated cost. Never colour-only: the figures are always written out. */
export function FundingBar({ allocated, estimatedCost, currency, compact = false, className }: FundingBarProps) {
  const state = computeFunding(allocated, estimatedCost);

  if (!state.hasEstimate) {
    return (
      <p className={cn("text-sm", className)}>
        <Money amount={allocated} currency={currency} /> <span className="text-muted">allocated · no estimate</span>
      </p>
    );
  }

  const valueText = `${formatMoney(allocated, currency)} allocated of ${formatMoney(estimatedCost, currency)}`;
  return (
    <div className={cn("min-w-32", className)}>
      <div
        role="meter"
        aria-label="Funding"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(state.percent)}
        aria-valuetext={valueText}
        className={cn("w-full overflow-hidden rounded-full bg-border", compact ? "h-1.5" : "h-2.5")}
      >
        <span
          className={cn("block h-full transition-[width] duration-300", state.fullyFunded ? "bg-success" : "bg-primary")}
          style={{ width: `${state.percent}%` }}
        />
      </div>
      <p className={cn("mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-muted", compact ? "text-xs" : "text-sm")}>
        <span>
          <Money amount={allocated} currency={currency} className="text-fg" /> of{" "}
          <Money amount={estimatedCost} currency={currency} />
        </span>
        <span className="tabular">
          {state.overFunded ? "Over-funded" : state.fullyFunded ? "Fully funded" : `${state.percent}%`}
        </span>
      </p>
    </div>
  );
}
