import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

interface MoneyProps {
  /** Decimal string from the API, e.g. "150000.00". */
  amount: string | null | undefined;
  currency: string;
  className?: string;
  /** De-emphasise (e.g. zero balances). */
  muted?: boolean;
}

/** Money is always rendered with tabular figures so columns line up. */
export function Money({ amount, currency, className, muted = false }: MoneyProps) {
  return (
    <span className={cn("tabular whitespace-nowrap", muted && "text-muted", className)}>
      {formatMoney(amount, currency)}
    </span>
  );
}
