"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, FileCheck2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { receiptVoidSchema, type Donation, type Donor, type Receipt, type ReceiptVoid } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FormAlert, type FieldControlProps } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { formatDate, formatMoney } from "@/lib/format";
import { isApiError } from "@/lib/problem";
import { normalizeDonationFilters } from "@/features/donations/api";
import { useDonationList } from "@/features/donations/hooks/use-donations";
import { DonorCombobox } from "@/features/donors/components/donor-combobox";
import { receiptPreviewUrl } from "@/features/receipts/api";
import { useIssueReceipt, useVoidReceipt } from "@/features/receipts/hooks/use-receipts";

// ---------- Issue -----------------------------------------------------

interface IssueReceiptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Issue for this donation directly (donation page); otherwise the donor and donation are picked. */
  donation?: Donation | null;
}

export function IssueReceiptDialog({ open, onOpenChange, donation }: IssueReceiptDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open ? <IssueForm fixedDonation={donation ?? null} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Donor first, then one of that donor's donations that has a payment (a receipt covers what was paid). */
function DonorPickerField({
  control,
  onDonationChange,
}: {
  control: FieldControlProps;
  onDonationChange: (donation: Donation | null) => void;
}) {
  const [donor, setDonor] = useState<Donor | null>(null);
  const [donationId, setDonationId] = useState("");
  const donationsQuery = useDonationList(normalizeDonationFilters({ donorId: donor?.id ?? "" }), !!donor);
  const candidates = donor
    ? (donationsQuery.data?.pages.flatMap((page) => page.data) ?? []).filter(
        (d) => d.donorId === donor.id && d.amountPaid !== "0.00",
      )
    : [];

  return (
    <div className="flex flex-col gap-3">
      <DonorCombobox
        {...control}
        value={donor}
        onChange={(next) => {
          setDonor(next);
          setDonationId("");
          onDonationChange(null);
        }}
      />
      <Select
        aria-label="Donation"
        value={donationId}
        onChange={(event) => {
          setDonationId(event.target.value);
          onDonationChange(candidates.find((d) => d.id === event.target.value) ?? null);
        }}
        disabled={!donor || candidates.length === 0}
      >
        <option value="">
          {!donor
            ? "Pick a donor first"
            : donationsQuery.isFetching
              ? "Loading donations…"
              : candidates.length === 0
                ? "No donation with a recorded payment"
                : "Choose a donation…"}
        </option>
        {candidates.map((d) => (
          <option key={d.id} value={d.id}>
            {formatDate(d.donationDate)} — {formatMoney(d.amountPaid, d.currency)} paid of {formatMoney(d.amount, d.currency)}
          </option>
        ))}
      </Select>
    </div>
  );
}

function IssueForm({ fixedDonation, onClose }: { fixedDonation: Donation | null; onClose: () => void }) {
  const issue = useIssueReceipt();
  const [selected, setSelected] = useState<Donation | null>(fixedDonation);
  const [email, setEmail] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const submit = () => {
    if (!selected) return;
    setServerError(null);
    issue.mutate(
      { donationId: selected.id, email },
      {
        onSuccess: onClose,
        onError: (error) => {
          if (isApiError(error) && [409, 422, 503].includes(error.status)) {
            setServerError(error.problem.errors?.[0]?.message ?? error.problem.detail ?? error.problem.title);
          } else {
            toastProblem(error, "Couldn't issue the receipt");
          }
        },
      },
    );
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogHeader>
        <DialogTitle>Issue receipt</DialogTitle>
        <DialogDescription>
          The receipt is for the amount paid so far and gets the next receipt number. A donation can have one active
          receipt at a time.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        {serverError ? <FormAlert title="The receipt was not issued">{serverError}</FormAlert> : null}

        {fixedDonation ? null : (
          <Field label="Donor" required>
            {(control) => <DonorPickerField control={control} onDonationChange={setSelected} />}
          </Field>
        )}

        {selected ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-input border border-border bg-muted/50 px-3 py-2.5 text-sm">
            <dt className="text-muted">Donor</dt>
            <dd className="font-medium">
              {selected.donorName} <CodeText className="text-xs text-muted">{selected.donorCode}</CodeText>
            </dd>
            <dt className="text-muted">Receipt amount</dt>
            <dd className="tabular font-semibold">{formatMoney(selected.amountPaid, selected.currency)}</dd>
            {selected.amountRemaining !== "0.00" ? (
              <>
                <dt className="text-muted">Still outstanding</dt>
                <dd className="tabular">{formatMoney(selected.amountRemaining, selected.currency)}</dd>
              </>
            ) : null}
          </dl>
        ) : null}

        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={email}
            onChange={(event) => setEmail(event.target.checked)}
            className="mt-0.5 size-4 accent-primary"
          />
          <span>
            Email the PDF to the donor when it is ready
            <span className="block text-xs text-muted">Needs an email address on the donor&apos;s record.</span>
          </span>
        </label>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={issue.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={issue.isPending} disabled={!selected}>
          <FileCheck2 aria-hidden="true" />
          Issue receipt
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------- Void ------------------------------------------------------

export function VoidReceiptDialog({ receipt, onOpenChange }: { receipt: Receipt | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={receipt !== null} onOpenChange={onOpenChange}>
      <DialogContent size="sm" role="alertdialog">
        {receipt ? <VoidForm receipt={receipt} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function VoidForm({ receipt, onClose }: { receipt: Receipt; onClose: () => void }) {
  const voidReceipt = useVoidReceipt();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ReceiptVoid>({ resolver: zodResolver(receiptVoidSchema), defaultValues: { reason: "" } });

  const onSubmit = handleSubmit(async ({ reason }) => {
    try {
      await voidReceipt.mutateAsync({ id: receipt.id, reason });
      toast.success(`${receipt.receiptNo} voided`, { description: "A new receipt can now be issued for this donation." });
      onClose();
    } catch (error) {
      if (applyProblemToForm(error, setError, ["reason"]) === 0) toastProblem(error, "Couldn't void the receipt");
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Void this receipt?</DialogTitle>
        <DialogDescription>
          <CodeText>{receipt.receiptNo}</CodeText> for {formatMoney(receipt.amount, receipt.currency)} to {receipt.donorName}{" "}
          stays on record, marked as voided. It can no longer be downloaded or emailed. This cannot be undone.
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <Field label="Reason for voiding" required error={errors.reason?.message} hint="Printed on the voided receipt and recorded in the audit log.">
          {(control) => <Textarea {...control} rows={3} maxLength={500} autoFocus {...register("reason")} />}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Keep receipt
        </Button>
        <Button type="submit" variant="danger" loading={isSubmitting}>
          <Ban aria-hidden="true" />
          Void receipt
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------- Preview ---------------------------------------------------

/**
 * The preview is the same HTML the PDF is rendered from, served by the API through /bff with a
 * sandboxing policy of its own; the frame is sandboxed here as well (no scripts, no forms).
 */
export function ReceiptPreviewDialog({ receipt, onOpenChange }: { receipt: Receipt | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={receipt !== null} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        {receipt ? (
          <>
            <DialogHeader>
              <DialogTitle>
                Receipt <CodeText>{receipt.receiptNo}</CodeText>
              </DialogTitle>
              <DialogDescription>
                {receipt.status === "voided" ? "Voided — shown for reference only." : "This is what the PDF contains."}
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="pb-6">
              <iframe
                title={`Preview of receipt ${receipt.receiptNo}`}
                src={receiptPreviewUrl(receipt.id)}
                sandbox=""
                referrerPolicy="no-referrer"
                className="h-[62dvh] w-full rounded-input border border-border bg-white"
              />
            </DialogBody>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
