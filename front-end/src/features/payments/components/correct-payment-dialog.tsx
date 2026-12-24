"use client";

import { DatePicker } from "@/components/ui/date-picker";
import { useEditConflict } from "@/features/use-edit-conflict";
import { fetchDonation } from "@/features/donations/api";
import { Controller, useForm } from "react-hook-form";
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
import {
  paymentUpdateSchema,
  type Payment,
  type PaymentUpdate,
  type PaymentUpdateInput,
} from "@hope/shared";
import { Select } from "@/components/ui/select";
import { useLookups } from "@/components/shell/lookups-context";
import { useCan } from "@/components/shell/session-context";
import { useCorrectPayment } from "@/features/payments/hooks/use-payments";

export function CorrectPaymentDialog({
  payment,
  onClose,
}: {
  payment: Payment | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={!!payment}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        {payment && <Form payment={payment} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function toFormValues(payment: Payment): PaymentUpdateInput {
  return {
    paymentDate: payment.paymentDate,
    method: payment.method,
    transactionRef: payment.transactionRef ?? "",
  };
}

async function latestPayment(payment: Payment) {
  const donation = await fetchDonation(payment.donationId);
  const latest = donation.payments.find((item) => item.id === payment.id);
  if (!latest) throw new Error("Payment unavailable");
  return latest;
}

function Form({ payment: initial, onClose }: { payment: Payment; onClose: () => void }) {
  const { paymentMethods, paymentMethodLabel } = useLookups();
  const canVoid = useCan("receipts:void");
  const update = useCorrectPayment(initial.id);
  const form = useForm<PaymentUpdateInput, unknown, PaymentUpdate>({
    resolver: schemaResolver(paymentUpdateSchema),
    defaultValues: toFormValues(initial),
  });
  const conflict = useEditConflict(initial, form, latestPayment, toFormValues);
  const payment = conflict.record;
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = form;
  const submit = handleSubmit(async (values) => {
    const body = {
      method: values.method === payment.method ? undefined : values.method,
      paymentDate: values.paymentDate === payment.paymentDate ? undefined : values.paymentDate,
      transactionRef:
        values.transactionRef === payment.transactionRef ? undefined : values.transactionRef,
    };
    if (Object.values(body).every((v) => v === undefined)) return onClose();
    try {
      await update.mutateAsync({ ...body, expectedRevision: conflict.revision });
      toast.success("Payment details corrected");
      onClose();
    } catch (error) {
      if (conflict.handle(error)) return;
      if (applyProblemToForm(error, setError, ["method", "transactionRef", "paymentDate"])) return;
      if (isApiError(error) && error.status === 409) {
        const detail = error.problem.detail || error.problem.title;
        setError("root", {
          message: canVoid
            ? detail
            : detail.replace(
                "Void the receipt first, then correct the payment.",
                "Ask someone who can void receipts.",
              ),
        });
      } else toastProblem(error, "Couldn't correct the payment");
    }
  });
  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Correct payment details</DialogTitle>
        <DialogDescription>
          <strong className="tabular text-fg">
            {formatMoney(payment.amount, payment.currency)}
          </strong>
          {" · "}
          The amount can&apos;t be changed. If it is wrong, the payment is reversed and recorded
          again.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        {conflict.notice}
        {errors.root && <FormAlert title="Payment not changed">{errors.root.message}</FormAlert>}
        <Field
          label="Date of payment"
          required
          latest={conflict.latest("paymentDate")}
          error={errors.paymentDate?.message}
        >
          {(c) => <Controller
            name="paymentDate"
            control={control}
            render={({ field }) => <DatePicker {...c} required {...field} />}
          />}
        </Field>
        <Field
          label="Paid Via"
          required
          latest={conflict.latest("method", paymentMethodLabel(payment.method))}
          error={errors.method?.message}
        >
          {(c) => (
            <Controller
              name="method"
              control={control}
              render={({ field }) => (
                <Select {...c} {...field}>
                  {!paymentMethods.some((m) => m.code === payment.method) && (
                    <option value={payment.method}>{paymentMethodLabel(payment.method)}</option>
                  )}
                  {paymentMethods.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              )}
            />
          )}
        </Field>
        <Field
          label="Transaction ID"
          optional
          latest={conflict.latest("transactionRef")}
          error={errors.transactionRef?.message}
        >
          {(c) => <Input {...c} maxLength={120} {...register("transactionRef")} />}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting || conflict.loading}>
          Save changes
        </Button>
      </DialogFooter>
    </form>
  );
}
