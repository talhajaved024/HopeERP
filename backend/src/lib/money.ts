import Decimal from "decimal.js";

/** All money arithmetic goes through decimal.js; values stay decimal strings ("150000.00"). */
export function money(value: string): Decimal {
  return new Decimal(value);
}

export function toMoneyString(value: Decimal): string {
  return value.toFixed(2);
}

export function subtractMoney(a: string, b: string): string {
  return toMoneyString(money(a).minus(b));
}

export function isLessThan(a: string, b: string): boolean {
  return money(a).lessThan(b);
}
