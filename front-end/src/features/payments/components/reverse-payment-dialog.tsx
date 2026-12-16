"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Undo2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { paymentReverseSchema, type Payment, type PaymentReverse } from "@hope/shared";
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
import { Field } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { formatDate, formatMoney } from "@/lib/format";
import { PaymentMethodName } from "@/components/shell/lookups-context";
import { useReversePayment } from "@/features/payments/hooks/use-payments";

interface ReversePaymentDialogProps {
  /** The payment to reverse; null keeps the dialog closed. */
  payment: Payment | null;
  /** Shown for context, e.g. the donor's name. */
  donorName?: string;
  onOpenChange: (open: boolean) => void;
}

export function ReversePaymentDialog({ payment, donorName, onOpenChange }: ReversePaymentDialogProps) {
  return (
    <Dialog open={payment !== null} onOpenChange={onOpenChange}>
      <DialogContent size="sm" role="alertdialog">
        {payment ? <ReverseForm payment={payment} donorName={donorName} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ReverseForm({ payment, donorName, onClose }: { payment: Payment; donorName?: string; onClose: () => void }) {
  const reverse = useReversePayment();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<PaymentReverse>({
    resolver: zodResolver(paymentReverseSchema),
    defaultValues: { reason: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const result = await reverse.mutateAsync({ paymentId: payment.id, body: values });
      toast.success("Payment reversed", {
        description: `${formatMoney(result.payment.amount, result.payment.currency)} — the donation now has ${formatMoney(result.donation.amountRemaining, result.donation.currency)} outstanding.`,
      });
      onClose();
    } catch (error) {
      if (applyProblemToForm(error, setError, ["reason"]) === 0) toastProblem(error, "Couldn't reverse the payment");
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Reverse this payment?</DialogTitle>
        <DialogDescription>
          The payment stays on record, marked as reversed, and the donation&apos;s balance is recalculated. This
          cannot be undone.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-input border border-border bg-muted/50 px-3 py-2.5 text-sm">
          {donorName ? (
            <>
              <dt className="text-muted">Donor</dt>
              <dd className="font-medium">{donorName}</dd>
            </>
          ) : null}
          <dt className="text-muted">Amount</dt>
          <dd className="tabular font-semibold">{formatMoney(payment.amount, payment.currency)}</dd>
          <dt className="text-muted">Paid on</dt>
          <dd>
            {formatDate(payment.paymentDate)} · <PaymentMethodName code={payment.method} />
          </dd>
          {payment.transactionRef ? (
            <>
              <dt className="text-muted">Reference</dt>
              <dd>
                <CodeText className="whitespace-normal break-all">{payment.transactionRef}</CodeText>
              </dd>
            </>
          ) : null}
        </dl>
        <Field label="Reason for the reversal" required error={errors.reason?.message} hint="Recorded in the audit log.">
          {(control) => <Textarea {...control} rows={3} maxLength={500} autoFocus {...register("reason")} />}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Keep payment
        </Button>
        <Button type="submit" variant="danger" loading={isSubmitting}>
          <Undo2 aria-hidden="true" />
          Reverse payment
        </Button>
      </DialogFooter>
    </form>
  );
}
