"use client";

import { DatePicker } from "@/components/ui/date-picker";
import { useDuplicateWarning } from "@/features/use-duplicate-warning";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { paymentCreateSchema, type Donation, type Donor, type PaymentCreate } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Money } from "@/components/ui/money";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { formatDate, formatMoney, todayIsoDate } from "@/lib/format";
import { useLookups } from "@/components/shell/lookups-context";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";
import { useOutstandingDonations } from "@/features/donations/hooks/use-donations";
import { DonorCombobox } from "@/features/donors/components/donor-combobox";
import { RemainingMeter } from "@/features/payments/components/remaining-meter";
import { usePaymentListInvalidation, useRecordPayment } from "@/features/payments/hooks/use-payments";
import { computeRemaining } from "@/features/payments/remaining";

interface PaymentFormValues {
  method: string;
  amount: string;
  paymentDate: string;
  transactionRef: string;
}

const FIELDS = ["method", "amount", "paymentDate", "transactionRef"] as const;

export const DUPLICATE_REFERENCE_MESSAGE =
  "A payment with this reference is already recorded. Check the reference — this payment may have been entered before.";

interface RecordPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Preselected donation (e.g. from the donation page); hides the donor/donation pickers. */
  donation?: Donation | null;
}

export function RecordPaymentDialog({ open, onOpenChange, donation }: RecordPaymentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        {/* Mounted only while open: every opening starts clean. */}
        <RecordPaymentForm fixedDonation={donation ?? null} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function DonationPicker({
  donor,
  selectedId,
  onSelect,
}: {
  donor: Donor;
  selectedId: string | null;
  onSelect: (donation: Donation) => void;
}) {
  const query = useOutstandingDonations(donor.id);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-2" role="status" aria-label="Loading outstanding donations">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <FormAlert title="Couldn't load this donor's donations">
        <button type="button" className="font-semibold underline underline-offset-4" onClick={() => void query.refetch()}>
          Try again
        </button>
      </FormAlert>
    );
  }
  if (query.data.length === 0) {
    return (
      <FormAlert tone="info" title="Nothing outstanding">
        {donor.fullName} has no donation waiting for payment.
      </FormAlert>
    );
  }

  return (
    <div role="radiogroup" aria-label="Outstanding donations" className="flex max-h-56 flex-col gap-2 overflow-y-auto pe-1">
      {query.data.map((donation) => {
        const selected = donation.id === selectedId;
        return (
          <button
            key={donation.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onSelect(donation)}
            className={cn(
              "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-input border bg-surface px-3 py-2.5 text-start text-sm transition-colors hover:bg-muted",
              selected ? "border-primary ring-4 ring-ring" : "border-border",
            )}
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">
                {formatDate(donation.donationDate)}
                {donation.campaignName ? <span className="text-muted"> · {donation.campaignName}</span> : null}
              </span>
              <span className="truncate text-xs text-muted">{donation.purpose ?? "No purpose given"}</span>
            </span>
            <span className="flex items-center gap-3">
              <StatusBadge status={donation.status} />
              <span className="flex flex-col items-end">
                <Money amount={donation.amountRemaining} currency={donation.currency} className="font-semibold" />
                <span className="text-xs text-muted">of {formatMoney(donation.amount, donation.currency)}</span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RecordPaymentForm({ fixedDonation, onClose }: { fixedDonation: Donation | null; onClose: () => void }) {
  const { paymentMethods } = useLookups();
  const [donor, setDonor] = useState<Donor | null>(null);
  const [picked, setPicked] = useState<Donation | null>(null);
  const [today] = useState(() => todayIsoDate());
  const donation = fixedDonation ?? picked;

  // One key for the lifetime of this opened form; a retry of the same form reuses it.
  const duplicate = useDuplicateWarning();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const record = useRecordPayment(idempotencyKey);
  const refreshLists = usePaymentListInvalidation();

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<PaymentFormValues, unknown, PaymentCreate>({
    resolver: schemaResolver<PaymentFormValues, typeof paymentCreateSchema>(paymentCreateSchema),
    defaultValues: { method: paymentMethods[0]?.code ?? "", amount: "", paymentDate: today, transactionRef: "" },
  });
  const entered = useWatch({ control, name: "amount" });
  const exceeds = donation ? computeRemaining(donation.amount, donation.amountPaid, entered).exceeds : false;

  const onSubmit = handleSubmit(async (values) => {
    if (!donation) return;
    if (computeRemaining(donation.amount, donation.amountPaid, values.amount).exceeds) {
      setError("amount", { type: "max", message: "The amount is more than the outstanding balance." }, { shouldFocus: true });
      return;
    }
    try {
      const result = await duplicate.save(values, (body) =>
        record.mutateAsync({ donationId: donation.id, body }),
      );
      if (!result) return;
      toast.success("Payment recorded", {
        description:
          result.donation.status === "paid"
            ? `${formatMoney(result.payment.amount, result.payment.currency)} — the donation is now fully paid.`
            : `${formatMoney(result.payment.amount, result.payment.currency)} — ${formatMoney(result.donation.amountRemaining, result.donation.currency)} still outstanding.`,
      });
      onClose();
    } catch (error) {
      if (isApiError(error) && error.slug === "idempotency-key-reused") {
        // An earlier attempt from this form was recorded after all (its answer never arrived),
        // and the payment was changed since. Nothing new is recorded: show what is there.
        toast.error("This payment may already be recorded", {
          description: "An earlier attempt from this form went through. Check the donation's payments before entering it again.",
        });
        refreshLists();
        onClose();
        return;
      }
      if (isApiError(error) && error.slug === "conflict") {
        // Unique bank reference: the same transfer was (probably) already entered.
        setError("transactionRef", { type: "server", message: DUPLICATE_REFERENCE_MESSAGE }, { shouldFocus: true });
        return;
      }
      if (isApiError(error) && error.slug === "payment-exceeds-donation") {
        setError(
          "amount",
          {
            type: "server",
            message:
              "The amount is more than the outstanding balance. Someone may have recorded a payment meanwhile — the balance has been refreshed.",
          },
          { shouldFocus: true },
        );
        refreshLists();
        if (!fixedDonation) setPicked(null);
        return;
      }
      if (applyProblemToForm(error, setError, FIELDS) === 0) toastProblem(error, "Couldn't record the payment");
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Record payment</DialogTitle>
        <DialogDescription>
          Log money received against a donation. Payments are never deleted — mistakes are reversed with a reason.
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-4">
        {fixedDonation ? (
          <div className="rounded-input border border-border px-3 py-2.5 text-sm">
            <p className="font-medium">
              {fixedDonation.donorName} <CodeText className="ms-1 text-xs text-muted">{fixedDonation.donorCode}</CodeText>
            </p>
            <p className="text-xs text-muted">
              Donation of {formatMoney(fixedDonation.amount, fixedDonation.currency)} on {formatDate(fixedDonation.donationDate)}
            </p>
          </div>
        ) : (
          <>
            <Field label="Donor" required>
              {(fieldControl) => (
                <DonorCombobox
                  {...fieldControl}
                  value={donor}
                  onChange={(next) => {
                    setDonor(next);
                    setPicked(null);
                  }}
                />
              )}
            </Field>
            {donor ? (
              <div className="flex flex-col gap-1.5">
                <Label asChild>
                  <span>Outstanding donation</span>
                </Label>
                <DonationPicker donor={donor} selectedId={picked?.id ?? null} onSelect={setPicked} />
              </div>
            ) : null}
          </>
        )}

        {donation ? (
          <>
            <RemainingMeter
              amount={donation.amount}
              amountPaid={donation.amountPaid}
              currency={donation.currency}
              entered={entered}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`Amount (${donation.currency})`} required error={errors.amount?.message}>
                {(fieldControl) => (
                  <Input
                    {...fieldControl}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    className="tabular"
                    {...register("amount")}
                  />
                )}
              </Field>
              <Field label="Payment date" required error={errors.paymentDate?.message}>
                {(fieldControl) => <Controller
                  name="paymentDate"
                  control={control}
                  render={({ field }) => <DatePicker {...fieldControl} max={today} required {...field} />}
                />}
              </Field>
              <Field label="Method" required error={errors.method?.message}>
                {(fieldControl) => (
                  <Controller
                    name="method"
                    control={control}
                    render={({ field }) => (
                      <Select {...fieldControl} {...field}>
                        {paymentMethods.map((method) => (
                          <option key={method.code} value={method.code}>
                            {method.label}
                          </option>
                        ))}
                      </Select>
                    )}
                  />
                )}
              </Field>
              <Field
                label="Transaction reference"
                optional
                error={errors.transactionRef?.message}
                hint="Bank or gateway reference. Each reference can be recorded once."
              >
                {(fieldControl) => (
                  <Input {...fieldControl} autoComplete="off" spellCheck={false} maxLength={120} className="font-mono" {...register("transactionRef")} />
                )}
              </Field>
            </div>
          </>
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting && !duplicate.confirming} disabled={duplicate.confirming || !donation || exceeds}>
          Record payment
        </Button>
      </DialogFooter>
      {duplicate.dialog}
    </form>
  );
}
