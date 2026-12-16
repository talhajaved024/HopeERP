import Decimal from "decimal.js";
import { parseMoney, toMoneyString } from "@/lib/format";

export interface RemainingState {
  /** Outstanding before this payment: amount − amountPaid. */
  outstanding: string;
  /** Outstanding after the entered amount (negative when it would overpay). */
  remaining: string;
  /** Share of the donation already paid, 0–100. */
  paidPercent: number;
  /** Share this payment would add, clamped so paid + entry ≤ 100. */
  entryPercent: number;
  /** The entered text is a usable, positive amount. */
  validEntry: boolean;
  /** The entry is larger than what is outstanding. */
  exceeds: boolean;
  /** This payment would settle the donation exactly. */
  settles: boolean;
}

function percent(part: Decimal, whole: Decimal): number {
  if (whole.lte(0)) return 0;
  return Decimal.max(0, Decimal.min(100, part.div(whole).times(100))).toDecimalPlaces(2).toNumber();
}

/**
 * Live "remaining" maths for the Record payment dialog:
 * remaining = amount − amountPaid − entered. All arithmetic is decimal (never JS floats).
 * The database trigger remains the authority; this only guides the user.
 */
export function computeRemaining(amount: string, amountPaid: string, entered: string): RemainingState {
  const total = new Decimal(amount);
  const paid = new Decimal(amountPaid);
  const outstanding = total.minus(paid);
  const entry = parseMoney(entered);
  const validEntry = entry !== null && entry.gt(0) && entry.decimalPlaces() <= 2;
  const applied = validEntry && entry ? entry : new Decimal(0);
  const remaining = outstanding.minus(applied);

  const paidPercent = percent(paid, total);
  return {
    outstanding: toMoneyString(outstanding),
    remaining: toMoneyString(remaining),
    paidPercent,
    entryPercent: Math.min(percent(applied, total), Math.max(0, 100 - paidPercent)),
    validEntry,
    exceeds: remaining.lt(0),
    settles: validEntry && remaining.eq(0),
  };
}
