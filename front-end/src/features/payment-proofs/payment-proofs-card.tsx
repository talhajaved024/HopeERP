"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, ImageIcon, Plus } from "lucide-react";
import {
  donationProofsPath,
  PROOFS_PER_DONATION,
  type Donation,
  type DonationProof,
} from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { donationKeys } from "@/features/donations/api";
import { AddProofDialog } from "@/features/lazy-forms";
import { bffDelete } from "@/lib/bff-client";
import { toastProblem } from "@/lib/form-errors";
import { formatDateTime } from "@/lib/format";
import { ProofTrigger } from "./proof-trigger";
import { useDonationProofs } from "./use-donation-proofs";

export function PaymentProofsCard({ donation }: { donation: Donation }) {
  const write = useCan("donations:write");
  const remove = useCan("records:remove");
  const query = useDonationProofs(donation.id);
  const files = query.data?.data ?? [];
  const full = files.length >= PROOFS_PER_DONATION;
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState<DonationProof | null>(null);
  const client = useQueryClient();
  const deletion = useMutation({
    mutationFn: (id: string) => bffDelete(donationProofsPath(donation.id) + "/" + id),
    onSuccess: () => setTarget(null),
    onError: (error) => toastProblem(error, "Couldn't remove the payment proof"),
    onSettled: () => client.invalidateQueries({ queryKey: donationKeys.all }),
  });

  return (
    <Card aria-label="Payment proofs">
      <CardHeader>
        <div>
          <CardTitle>Payment proofs</CardTitle>
          <CardDescription>Only visible to staff with access to this donation.</CardDescription>
        </div>
        {write && (
          <Dialog open={adding} onOpenChange={setAdding}>
            <DialogTrigger asChild>
              <Button size="sm" variant="secondary" disabled={!query.isSuccess || full}>
                <Plus aria-hidden="true" /> Add proof
              </Button>
            </DialogTrigger>
            <AddProofDialog donationId={donation.id} open={adding} close={() => setAdding(false)} />
          </Dialog>
        )}
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <div role="status" aria-label="Loading payment proofs">
            <Skeleton className="h-10" />
          </div>
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : files.length === 0 ? (
          <p className="text-sm text-muted">No payment proofs yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {files.map((file, index) => {
              const Icon = file.kind === "pdf" ? FileText : ImageIcon;
              const label = (file.kind === "pdf" ? "PDF" : "Image") + " · " + (index + 1);
              return (
                <li key={file.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <ProofTrigger donation={donation} initialId={file.id}>
                    <button
                      type="button"
                      className="flex min-h-9 items-center gap-3 rounded-input text-start hover:underline"
                    >
                      <Icon className="size-5 shrink-0 text-primary-text" aria-hidden="true" />
                      <span>
                        <span className="font-medium text-primary-text">{label}</span>
                        <span className="block text-xs text-muted">
                          {file.sentByDonor ? "Sent by the donor" : "Added by staff"} ·{" "}
                          {formatDateTime(file.createdAt)}
                        </span>
                      </span>
                    </button>
                  </ProofTrigger>
                  {write && remove && (
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      aria-label={"Remove " + label}
                      onClick={() => setTarget(file)}
                    >
                      Remove
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {write && full && (
          <p className="text-sm text-muted">
            Limit reached ({PROOFS_PER_DONATION} payment proofs).
          </p>
        )}
      </CardContent>
      {write && remove && (
        <ConfirmDialog
          open={!!target}
          onOpenChange={(open) => !open && setTarget(null)}
          title="Remove payment proof?"
          confirmLabel="Remove"
          destructive
          loading={deletion.isPending}
          description={
            "This will permanently remove the " +
            (target?.kind === "pdf" ? "PDF" : "image") +
            " added " +
            formatDateTime(target?.createdAt) +
            "."
          }
          onConfirm={() => target && deletion.mutate(target.id)}
        />
      )}
    </Card>
  );
}
