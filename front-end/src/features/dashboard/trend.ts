import Decimal from "decimal.js";

/**
 * Whole-percent change from `previous` to `current` (decimal strings). Null when there is
 * nothing to compare against — a percentage of zero would be meaningless.
 */
export function percentChange(current: string, previous: string): number | null {
  const before = new Decimal(previous);
  if (before.isZero()) return null;
  return new Decimal(current).minus(before).div(before).times(100).toDecimalPlaces(0).toNumber();
}
