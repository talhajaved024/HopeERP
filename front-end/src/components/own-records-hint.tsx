"use client";

import { useSession } from "@/components/shell/session-context";

const TEXT = {
  submissions: "You see submissions assigned to you.",
  money: "You see the donations you recorded, with their payments, receipts and allocations.",
  donors: "Every donor is listed; email and phone are shown for the donors you added.",
  dashboard: "Money figures are from the donations you recorded; projects are for the whole club.",
} as const;

/**
 * One sentence after a page's description when the signed-in user's role sees only its own
 * records (migration 0043), so a shorter list is never mistaken for missing data. Nothing for a
 * role that sees all records.
 */
export function OwnRecordsHint({ on }: { on: keyof typeof TEXT }) {
  const { dataScope } = useSession();
  if (dataScope !== "own") return null;
  return <> {TEXT[on]}</>;
}
