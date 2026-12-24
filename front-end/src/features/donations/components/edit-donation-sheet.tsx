"use client";

import { DatePicker } from "@/components/ui/date-picker";
import { useEditConflict } from "@/features/use-edit-conflict";
import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Decimal from "decimal.js";
import { useController, Controller, useForm, useWatch } from "react-hook-form";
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
import { donationKeys, fetchDonation, updateDonation } from "@/features/donations/api";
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
type Values = Pick<Donation, (typeof fields)[number]>;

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

function toFormValues(donation: Donation): Values {
  return {
    donationDate: donation.donationDate,
    amount: donation.amount,
    projectNameCode: donation.projectNameCode,
    projectTypeCode: donation.projectTypeCode,
    source: donation.source,
    receivedVia: donation.receivedVia ?? "",
    beneficiaryName: donation.beneficiaryName ?? "",
    referenceCode: donation.referenceCode ?? "",
    purpose: donation.purpose ?? "",
    notes: donation.notes ?? "",
    campaignId: donation.campaignId,
    paymentMode: donation.paymentMode,
  };
}

function EditForm({ donation, onClose }: { donation: Donation; onClose: () => void }) {
  const typeRef = useRef<HTMLButtonElement>(null);
  const { statuses } = useLookups();
  const campaigns = useCampaigns();
  const client = useQueryClient();
  const update = useMutation({
    mutationFn: (body: DonationUpdate) => updateDonation(donation.id, body),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: donationKeys.all });
      void client.invalidateQueries({ queryKey: donorKeys.all });
      void client.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
  const form = useForm<Values, unknown, DonationUpdate>({
    resolver: schemaResolver<Values, typeof donationUpdateSchema>(donationUpdateSchema),
    defaultValues: toFormValues(donation),
  });
  const conflict = useEditConflict(
    donation,
    form,
    (current) => fetchDonation(current.id),
    toFormValues,
    ["projectNameCode", "projectTypeCode"],
  );
  const original = conflict.record;
  const {
    register,
    handleSubmit,
    setError,
    control,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting },
  } = form;
  const source = useController({ control, name: "source" });
  const campaign = useController({ control, name: "campaignId" });
  const selection = useProjectChoice(useWatch({ control }), original);
  const minimum = Decimal.max(donation.amountPaid, donation.amountAllocated).toFixed(2);
  const submit = async (values: DonationUpdate) => {
    if (selection.needsType) {
      setError("projectTypeCode", { type: "required", message: "Choose a project type" });
      typeRef.current?.focus();
      return;
    }
    const changes = { ...values };
    for (const key of fields) {
      if (values[key] === original[key]) delete changes[key];
    }
    if (changes.amount && new Decimal(changes.amount).eq(original.amount)) delete changes.amount;
    if (!Object.keys(changes).length) return onClose();
    try {
      await update.mutateAsync({ ...changes, expectedRevision: conflict.revision });
      toast.success("Donation updated");
      onClose();
    } catch (error) {
      if (conflict.handle(error)) return;
      if (!applyProblemToForm(error, setError, fields))
        toastProblem(error, "Couldn't update the donation");
    }
  };
  return (
    <form
      onSubmit={(event) => void handleSubmit(submit)(event)}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <SheetHeader>
        <SheetTitle>Edit donation</SheetTitle>
        <SheetDescription>
          Record No. {original.recordNo} · {original.donorName} · {original.currency}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="flex flex-col gap-4">
        {conflict.notice}
        {donation.receiptNo && (
          <p className="rounded-input border border-border p-3 text-sm">
            Receipt {donation.receiptNo} has already been issued. It doesn&apos;t change when you
            edit the donation.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Date"
            required
            latest={conflict.latest("donationDate")}
            error={errors.donationDate?.message}
          >
            {(c) => <Controller
              name="donationDate"
              control={control}
              render={({ field }) => <DatePicker {...c} required {...field} />}
            />}
          </Field>
          <Field
            label="Amount"
            required
            latest={conflict.latest("amount")}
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
          typeRef={typeRef}
          latestName={conflict.latest("projectNameCode", original.projectNameLabel)}
          latestType={conflict.latest("projectTypeCode", original.projectTypeLabel)}
          errors={errors}
          onChange={(name, type) => {
            setValue("projectNameCode", name || null, { shouldDirty: true });
            setValue("projectTypeCode", type || null, { shouldDirty: true });
            clearErrors(["projectNameCode", "projectTypeCode"]);
          }}
        />
        <div className="text-sm">
          <p>Allocated to · {donation.projects.join(", ") || "Unallocated"}</p>
          <p className="text-xs text-muted">This doesn&apos;t move money between projects.</p>
        </div>
        <DonationFields
          source={source.field}
          campaign={campaign.field}
          register={register}
          errors={errors}
          campaigns={campaigns}
          donation={original}
          latest={conflict.latest}
        />
        <Field
          label="Payment mode"
          optional
          latest={conflict.latest(
            "paymentMode",
            statuses("payment_mode").find((m) => m.code === original.paymentMode)?.label,
          )}
          error={errors.paymentMode?.message}
        >
          {(c) => (
            <Controller
              name="paymentMode"
              control={control}
              render={({ field }) => (
                <Select {...c} {...field} onChange={(value) => field.onChange(value || null)}>
                  <option value="">No payment mode recorded</option>
                  {statuses("payment_mode").map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              )}
            />
          )}
        </Field>
      </SheetBody>
      <SheetFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting || conflict.loading}>
          Save changes
        </Button>
      </SheetFooter>
    </form>
  );
}
