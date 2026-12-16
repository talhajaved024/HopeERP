import Decimal from "decimal.js";

export interface FundingState {
  /** 0–100, how much of the estimate is covered. 0 when there is no estimate. */
  percent: number;
  hasEstimate: boolean;
  fullyFunded: boolean;
  overFunded: boolean;
}

/** Decimal-exact share of a project's estimated cost covered by allocations. */
export function computeFunding(allocated: string, estimatedCost: string | null): FundingState {
  if (estimatedCost === null) {
    return { percent: 0, hasEstimate: false, fullyFunded: false, overFunded: false };
  }
  const estimate = new Decimal(estimatedCost);
  const given = new Decimal(allocated);
  if (estimate.isZero()) {
    return { percent: given.isZero() ? 0 : 100, hasEstimate: true, fullyFunded: true, overFunded: given.greaterThan(0) };
  }
  const percent = Decimal.min(100, given.div(estimate).times(100)).toDecimalPlaces(1).toNumber();
  return {
    percent,
    hasEstimate: true,
    fullyFunded: given.greaterThanOrEqualTo(estimate),
    overFunded: given.greaterThan(estimate),
  };
}
