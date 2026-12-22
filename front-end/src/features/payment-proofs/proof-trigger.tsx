"use client";

import { useState, type ReactElement } from "react";
import { Paperclip } from "lucide-react";
import type { Donation } from "@hope/shared";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Money } from "@/components/ui/money";
import { DonationProofViewer } from "@/features/lazy-forms";
import { formatMoney } from "@/lib/format";

export function ProofTrigger({
  donation,
  initialId,
  children,
}: {
  donation: Donation;
  initialId?: string;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DonationProofViewer open={open} donation={donation} initialId={initialId} />
    </Dialog>
  );
}

export function DonationAmount({ donation }: { donation: Donation }) {
  const amount = (
    <Money amount={donation.amount} currency={donation.currency} className="font-medium" />
  );
  if (!donation.proofCount) return amount;
  return (
    <ProofTrigger donation={donation}>
      <button
        type="button"
        className="inline-flex min-h-7 items-center gap-1 rounded-sm text-primary-text underline-offset-4 hover:underline"
        aria-label={"View payment proof, " + formatMoney(donation.amount, donation.currency)}
      >
        <Paperclip className="size-3.5" aria-hidden="true" />
        {amount}
      </button>
    </ProofTrigger>
  );
}
