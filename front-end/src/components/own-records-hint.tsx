"use client";

import { useSession } from "@/components/shell/session-context";

const TEXT = {
  submissions: "You see submissions assigned to you.",
  money: "You see the donations you recorded, with their payments, receipts and allocations.",
  donors: "Every donor is listed; email and phone are shown for the donors you added.",
  dashboard: "Money figures are from the donations you recorded; projects are for the whole club.",
} as const;

/** Explain why a list or total may cover only part of the club's records. */
export function OwnRecordsHint({ on }: { on: keyof typeof TEXT }) {
  const { dataScope, user } = useSession();
  if (dataScope === "all") return null;
  if (dataScope === "own") return <> {TEXT[on]}</>;

  const who = `you or another ${user.roleLabel.toLowerCase()}`;
  const shared = {
    submissions: `You see submissions assigned to ${who}.`,
    money: `You see donations recorded by ${who}, with their payments, receipts and allocations.`,
    donors: `Every donor is listed. Email and phone are shown for donors added by ${who}.`,
    dashboard: `Money figures cover donations recorded by ${who}. Projects are for the whole club.`,
  };
  return <> {shared[on]}</>;
}
