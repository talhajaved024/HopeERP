"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Decimal from "decimal.js";
import { useForm, useWatch } from "react-hook-form";
import { donationUpdateSchema, type Donation, type DonationUpdate } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { formatMoney } from "@/lib/format";
import { useLookups } from "@/components/shell/lookups-context";
import { useCampaigns } from "@/features/donations/hooks/use-donations";
import { donationKeys, updateDonation } from "@/features/donations/api";
import { donorKeys } from "@/features/donors/api";
import { projectKeys } from "@/features/projects/api";
import { DonationFields } from "./donation-fields";
import { DonationProjectFields, useProjectChoice } from "./donation-project-fields";

const fields = [
  "projectNameCode",
  "projectTypeCode",
  "donationDate",
  "amount",
  "source",
  "receivedVia",
  "beneficiaryName",
  "referenceCode",
  "purpose",
  "notes",
  "campaignId",
  "paymentMode",
] as const;
type Values = Record<Exclude<(typeof fields)[number], "projectNameCode" | "projectTypeCode">, string> &
  Pick<Donation, "projectNameCode" | "projectTypeCode">;

export function EditDonationSheet({
  donation,
  onClose,
}: {
  donation: Donation | null;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={!!donation}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="sm:max-w-xl">
        {donation && <EditForm donation={donation} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function EditForm({ donation, onClose }: { donation: Donation; onClose: () => void }) {
  // Compare with the snapshot the user opened, even after a background refresh.
  const [original] = useState(donation);
  const { statuses } = useLookups();
  const campaigns = useCampaigns();
  const client = useQueryClient();
  const update = useMutation({
    mutationFn: (body: DonationUpdate) => updateDonation(original.id, body),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: donationKeys.all });
      void client.invalidateQueries({ queryKey: donorKeys.all });
      void client.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
  const {
    register,
    handleSubmit,
    setError,
    control,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<Values, unknown, DonationUpdate>({
    resolver: schemaResolver<Values, typeof donationUpdateSchema>(donationUpdateSchema),
    defaultValues: {
      ...Object.fromEntries(fields.map((key) => [key, original[key] ?? ""])),
      projectNameCode: original.projectNameCode,
      projectTypeCode: original.projectTypeCode,
    },
  });
  const selection = useProjectChoice(useWatch({ control }), original);
  const minimum = Decimal.max(donation.amountPaid, donation.amountAllocated).toFixed(2);
  const submit = handleSubmit(async (values) => {
    if (selection.needsType) {
      setError("projectTypeCode", { type: "required", message: "Choose a project type" });
      return;
    }
    const changes = { ...values };
    for (const key of fields) {
      if (values[key] === original[key]) delete changes[key];
    }
    if (changes.amount && new Decimal(changes.amount).eq(original.amount)) delete changes.amount;
    if (!Object.keys(changes).length) return onClose();
    try {
      await update.mutateAsync(changes);
      toast.success("Donation updated");
      onClose();
    } catch (error) {
      if (!applyProblemToForm(error, setError, fields))
        toastProblem(error, "Couldn't update the donation");
    }
  });
  const nullable = { setValueAs: (value: string) => value || null };
  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>Edit donation</SheetTitle>
        <SheetDescription>
          Record No. {original.recordNo} · {original.donorName} · {original.currency}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="flex flex-col gap-4">
        {donation.receiptNo && (
          <p className="rounded-input border border-border p-3 text-sm">
            Receipt {donation.receiptNo} has already been issued. It doesn&apos;t change when you
            edit the donation.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date" required error={errors.donationDate?.message}>
            {(c) => <Input {...c} type="date" {...register("donationDate")} />}
          </Field>
          <Field
            label="Amount"
            required
            error={errors.amount?.message}
            hint={`At least ${formatMoney(minimum, original.currency)}: already paid or allocated`}
          >
            {(c) => (
              <Input {...c} inputMode="decimal" className="tabular" {...register("amount")} />
            )}
          </Field>
        </div>
        <DonationProjectFields
          choice={selection}
          errors={errors}
          onChange={(name, type) => {
            setValue("projectNameCode", name || null);
            setValue("projectTypeCode", type || null);
            clearErrors(["projectNameCode", "projectTypeCode"]);
          }}
        />
        <div className="text-sm">
          <p>Allocated to · {donation.projects.join(", ") || "Unallocated"}</p>
          <p className="text-xs text-muted">This doesn&apos;t move money between projects.</p>
        </div>
        <DonationFields
          register={(name) =>
            register(name, name === "campaignId" || name === "source" ? nullable : undefined)
          }
          errors={errors}
          campaigns={campaigns}
          donation={original}
        />
        <Field label="Payment mode" optional error={errors.paymentMode?.message}>
          {(c) => (
            <Select {...c} {...register("paymentMode", nullable)}>
              <option value="">No payment mode recorded</option>
              {statuses("payment_mode").map((m) => (
                <option key={m.code} value={m.code}>
                  {m.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </SheetBody>
      <SheetFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting}>
          Save changes
        </Button>
      </SheetFooter>
    </form>
  );
}
