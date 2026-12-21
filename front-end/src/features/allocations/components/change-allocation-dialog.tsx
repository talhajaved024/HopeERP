"use client";

import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError } from "@/lib/problem";
import { formatMoney } from "@/lib/format";
import Decimal from "decimal.js";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { allocationUpdateSchema, type Allocation, type AllocationUpdate } from "@hope/shared";
import { useCan } from "@/components/shell/session-context";
import { updateAllocation } from "@/features/allocations/api";
import { projectKeys } from "@/features/projects/api";
import { donationKeys } from "@/features/donations/api";

export function ChangeAllocationDialog({
  allocation,
  onClose,
}: {
  allocation: Allocation | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={!!allocation}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        {allocation && <Form allocation={allocation} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ allocation, onClose }: { allocation: Allocation; onClose: () => void }) {
  const canReduce = useCan("allocations:reduce");
  const client = useQueryClient();
  const update = useMutation({
    mutationFn: (body: AllocationUpdate) => updateAllocation(allocation.id, body),
    onSettled: () => {
      // These prefixes also cover the funding sources and unallocated lists.
      void client.invalidateQueries({ queryKey: projectKeys.all });
      void client.invalidateQueries({ queryKey: donationKeys.all });
    },
  });
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<AllocationUpdate>({
    resolver: schemaResolver(allocationUpdateSchema),
    defaultValues: { amount: allocation.amount },
  });
  const submit = handleSubmit(async (values) => {
    const total = new Decimal(values.amount);
    if (total.eq(allocation.amount)) return onClose();
    if (!canReduce && total.lt(allocation.amount)) {
      setError(
        "amount",
        { message: "Enter a total at least as high as the current amount." },
        { shouldFocus: true },
      );
      return;
    }
    try {
      await update.mutateAsync(values);
      toast.success("Allocation updated");
      onClose();
    } catch (error) {
      if (applyProblemToForm(error, setError, ["amount"])) return;
      if (isApiError(error) && [403, 422].includes(error.status))
        setError("root", { message: error.problem.detail || error.problem.title });
      else toastProblem(error, "Couldn't update the allocation");
    }
  });
  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Change amount</DialogTitle>
        <DialogDescription>
          {allocation.donorName} · {allocation.projectTitle}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        {errors.root && <FormAlert title="Allocation not changed">{errors.root.message}</FormAlert>}
        <p className="text-sm">
          Current amount{" "}
          <strong className="tabular">{formatMoney(allocation.amount, allocation.currency)}</strong>
        </p>
        <Field
          label={`New total (${allocation.currency})`}
          required
          error={errors.amount?.message}
          hint={canReduce ? undefined : "You can add money, but not lower it"}
        >
          {(c) => <Input {...c} inputMode="decimal" className="tabular" {...register("amount")} />}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting}>
          Save changes
        </Button>
      </DialogFooter>
    </form>
  );
}
