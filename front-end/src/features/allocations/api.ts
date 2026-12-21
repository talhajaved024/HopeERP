import Decimal from "decimal.js";
import type { Allocation, AllocationCreate, AllocationUpdate, Donation, Paginated } from "@hope/shared";
import { bffGet, bffPatch, bffPost } from "@/lib/bff-client";
import { toQueryString } from "@/lib/utils";
import { donationKeys } from "@/features/donations/api";

export const ALLOCATION_PAGE_SIZE = 50;

/** Lives under the donations list prefix, so any donation mutation refreshes it too. */
export const unallocatedDonationsKey = [...donationKeys.lists(), { unallocated: true }] as const;

export const unallocatedDonationsPath = (cursor?: string | null) =>
  `/donations${toQueryString({ unallocated: "true", limit: ALLOCATION_PAGE_SIZE, cursor })}`;

export const fetchUnallocatedDonations = (cursor: string | null, signal?: AbortSignal) =>
  bffGet<Paginated<Donation>>(unallocatedDonationsPath(cursor), signal);

export const createAllocation = (body: AllocationCreate) =>
  bffPost<Allocation>("/allocations", body);

export const updateAllocation = (id: string, body: AllocationUpdate) =>
  bffPatch<Allocation>(`/allocations/${encodeURIComponent(id)}`, body);

// ---------- Decimal-exact helpers for the split dialog ----------------

const MONEY_INPUT = /^\d{1,12}(\.\d{1,2})?$/;

/** A share of `total` (0–100 %), rounded down to whole currency cents. */
export function shareOf(total: string, percent: number): string {
  return new Decimal(total)
    .times(percent)
    .div(100)
    .toDecimalPlaces(2, Decimal.ROUND_DOWN)
    .toFixed(2);
}

export interface SplitState {
  valid: boolean;
  exceeds: boolean;
  /** What stays unallocated on the donation after this allocation. */
  remaining: string;
  /** Slider position, 0–100. */
  percent: number;
}

export function computeSplit(unallocated: string, entered: string): SplitState {
  const text = entered.trim();
  const available = new Decimal(unallocated);
  if (!MONEY_INPUT.test(text))
    return { valid: false, exceeds: false, remaining: available.toFixed(2), percent: 0 };
  const amount = new Decimal(text);
  const exceeds = amount.greaterThan(available);
  return {
    valid: amount.greaterThan(0) && !exceeds,
    exceeds,
    remaining: Decimal.max(0, available.minus(amount)).toFixed(2),
    percent: available.isZero()
      ? 0
      : Decimal.min(100, amount.div(available).times(100)).toDecimalPlaces(0).toNumber(),
  };
}

export const addMoney = (a: string, b: string) => new Decimal(a).plus(b).toFixed(2);
export const subtractMoney = (a: string, b: string) => new Decimal(a).minus(b).toFixed(2);
