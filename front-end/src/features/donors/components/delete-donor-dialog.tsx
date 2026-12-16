"use client";

import type { Donor } from "@hope/shared";
import { CodeText } from "@/components/ui/code-text";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { useDeleteDonor } from "@/features/donors/hooks/use-donors";

export function DeleteDonorDialog({
  donor,
  onOpenChange,
  onDeleted,
}: {
  /** The donor to delete; null keeps the dialog closed. */
  donor: Donor | null;
  onOpenChange: (open: boolean) => void;
  onDeleted?: (donor: Donor) => void;
}) {
  const remove = useDeleteDonor();

  const confirm = () => {
    if (!donor) return;
    remove.mutate(donor.id, {
      onSuccess: () => {
        toast.success("Donor removed", { description: `${donor.fullName} · ${donor.donorCode}` });
        onOpenChange(false);
        onDeleted?.(donor);
      },
      onError: (error) => toastProblem(error, "Couldn't remove the donor"),
    });
  };

  return (
    <ConfirmDialog
      open={donor !== null}
      onOpenChange={onOpenChange}
      title="Remove this donor?"
      description={
        donor ? (
          <>
            <strong className="font-semibold text-fg">{donor.fullName}</strong> (<CodeText>{donor.donorCode}</CodeText>)
            will be hidden from lists and searches. Their donations, payments and receipts are kept for the
            financial record.
          </>
        ) : (
          ""
        )
      }
      confirmLabel="Remove donor"
      destructive
      loading={remove.isPending}
      onConfirm={confirm}
    />
  );
}
