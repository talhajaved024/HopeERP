"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { usePortalNavigate } from "@/components/shell/portal-link";
import Decimal from "decimal.js";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { useForm, useWatch, type Path } from "react-hook-form";
import {
  DEFAULT_CURRENCY,
  donationCreateSchema,
  isProjectClosed,
  type Donation,
  type Donor,
  type DonationCreate,
  type PaymentMode,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { Field, FieldError } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { formatDate, formatMoney, parseMoney, todayIsoDate } from "@/lib/format";
import { PaymentMethodName, useLookups } from "@/components/shell/lookups-context";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";
import { useCampaigns, useCreateDonation, useOutstandingDonations } from "@/features/donations/hooks/use-donations";
import { OutstandingNotice, outstandingSummary } from "@/features/donations/components/outstanding-notice";
import { DonorCombobox } from "@/features/donors/components/donor-combobox";
import { DonorFormSheet } from "@/features/donors/components/donor-form-sheet";
import { DUPLICATE_REFERENCE_MESSAGE, RecordPaymentDialog } from "@/features/payments/components/record-payment-dialog";
import { normalizeProjectFilters } from "@/features/projects/api";
import { useProjectList } from "@/features/projects/hooks/use-projects";
import { useCan } from "@/components/shell/session-context";

/**
 * The donation form follows the club's tracking sheet, column by column (owner's request,
 * 29 Nov 2026): Record No (given by the system when saved), Date, Amount, Transaction ID, Date of
 * Payment, Paid Via, Note, donor, Beneficiary Name, Project, Payment Mode, Outstanding Amount
 * (worked out), Project Type (the chosen project's), Representative (whoever is signed in),
 * Via HopeClub Number, Source and the reference code.
 */
interface DonationFormValues {
  donorId: string;
  campaignId: string;
  donationDate: string;
  amount: string;
  currency: string;
  purpose: string;
  beneficiaryName: string;
  notes: string;
  source: string;
  referenceCode: string;
  receivedVia: string;
  projectId: string;
  paymentMode: string;
  payment?: {
    method: string;
    amount: string;
    paymentDate: string;
    transactionRef: string;
  };
}

type FieldName = Path<DonationFormValues>;

/** How the money is coming: all of it now, part of it now, or none yet (a pledge). */
type PayChoice = PaymentMode | "none";

const STEPS = ["Donor", "Donation", "Payment", "Review"] as const;
const LAST_STEP = STEPS.length - 1;

const STEP_FIELDS: readonly (readonly FieldName[])[] = [
  ["donorId"],
  ["amount", "currency", "donationDate", "projectId", "purpose", "beneficiaryName", "source", "referenceCode", "receivedVia", "notes", "campaignId"],
  ["payment.method", "payment.amount", "payment.paymentDate", "payment.transactionRef"],
  [],
];
const ALL_FIELDS: readonly FieldName[] = STEP_FIELDS.flat();

function stepOfField(field: string): number {
  const index = STEP_FIELDS.findIndex((fields) => fields.some((f) => f === field));
  return index === -1 ? LAST_STEP : index;
}

interface NewDonationSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Preselect a donor (e.g. opened from the donor page). */
  donor?: Donor | null;
}

export function NewDonationSheet({ open, onOpenChange, donor }: NewDonationSheetProps) {
  // "Record payment" on an unpaid earlier donation: this form closes and the payment form opens
  // for that donation. Nothing typed here is saved: the money was a payment, not a new donation.
  const [payFor, setPayFor] = useState<Donation | null>(null);
  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="sm:max-w-xl">
          {/* Mounted per opening: fresh values and ONE fresh Idempotency-Key per opened form. */}
          <NewDonationForm
            initialDonor={donor ?? null}
            onClose={() => onOpenChange(false)}
            onPayInstead={(donation) => {
              onOpenChange(false);
              setPayFor(donation);
            }}
          />
        </SheetContent>
      </Sheet>
      <RecordPaymentDialog open={payFor !== null} onOpenChange={(next) => !next && setPayFor(null)} donation={payFor} />
    </>
  );
}

function Stepper({ step }: { step: number }) {
  return (
    <ol className="flex items-center gap-2" aria-label="Progress">
      {STEPS.map((label, index) => {
        const done = index < step;
        const current = index === step;
        return (
          <li key={label} aria-current={current ? "step" : undefined} className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span
              aria-hidden="true"
              className={cn("h-1 rounded-full transition-colors", done || current ? "bg-primary" : "bg-border")}
            />
            <span className={cn("flex items-center gap-1 truncate text-xs font-medium", current ? "text-fg" : "text-muted")}>
              {done ? <Check className="size-3 shrink-0 text-primary-text" aria-hidden="true" /> : null}
              <span className="truncate">
                <span className="sr-only">
                  Step {index + 1} of {STEPS.length}:{" "}
                </span>
                {label}
                {done ? <span className="sr-only"> (done)</span> : null}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ReviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-sm text-muted">{label}</dt>
      <dd className="min-w-0 text-end text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/** One of the three payment choices, as a large radio. */
function PayOption({
  value,
  selected,
  onSelect,
  title,
  description,
}: {
  value: PayChoice;
  selected: boolean;
  onSelect: (value: PayChoice) => void;
  title: string;
  description: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-input border px-3 py-3 text-sm transition-colors",
        selected ? "border-primary bg-primary/10" : "border-border hover:bg-muted",
      )}
    >
      <input
        type="radio"
        name="payment-mode"
        value={value}
        checked={selected}
        onChange={() => onSelect(value)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--primary-solid)]"
      />
      <span>
        <span className="font-medium">{title}</span>
        <span className="block text-xs text-muted">{description}</span>
      </span>
    </label>
  );
}

const ALL_PROJECTS = normalizeProjectFilters({});

function NewDonationForm({
  initialDonor,
  onClose,
  onPayInstead,
}: {
  initialDonor: Donor | null;
  onClose: () => void;
  onPayInstead: (donation: Donation) => void;
}) {
  const navigate = usePortalNavigate();
  const { paymentMethods, donationSources, statusLabel } = useLookups();
  const canCreateDonor = useCan("donors:write");
  const canRecordPayment = useCan("payments:write");
  // Choosing a project allocates the donation to it, which is its own permission.
  const canAllocate = useCan("allocations:write");

  // One key for the lifetime of this opened form; a retry of the same form reuses it.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [today] = useState(() => todayIsoDate());
  const [step, setStep] = useState(initialDonor ? 1 : 0);
  const [donor, setDonor] = useState<Donor | null>(initialDonor);
  // Most donations in the sheet are paid in full when they are recorded.
  const [choice, setChoice] = useState<PayChoice>(canRecordPayment ? "full" : "none");
  const [donorSheet, setDonorSheet] = useState<{ open: boolean; name: string }>({ open: false, name: "" });
  const withPayment = choice !== "none";

  const campaigns = useCampaigns();
  const create = useCreateDonation(idempotencyKey);
  // Projects that can still receive money (the form's Project field).
  const projectsQuery = useProjectList(ALL_PROJECTS, canAllocate);
  const openProjects = (projectsQuery.data?.pages.flatMap((page) => page.data) ?? []).filter((project) => !isProjectClosed(project.status));
  // What this donor still owes on earlier donations. A check for the person entering, never a
  // block: if it cannot be loaded the form works as before.
  const unpaid = useOutstandingDonations(donor?.id ?? null).data ?? [];
  const unpaidNotice = donor ? (
    <OutstandingNotice donorName={donor.fullName} donations={unpaid} onRecordPayment={canRecordPayment ? onPayInstead : undefined} />
  ) : null;

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    getValues,
    trigger,
    unregister,
    control,
    formState: { errors, isSubmitting },
  } = useForm<DonationFormValues, unknown, DonationCreate>({
    resolver: schemaResolver<DonationFormValues, typeof donationCreateSchema>(donationCreateSchema),
    defaultValues: {
      donorId: initialDonor?.id ?? "",
      campaignId: "",
      donationDate: today,
      amount: "",
      currency: DEFAULT_CURRENCY,
      purpose: "",
      beneficiaryName: "",
      notes: "",
      source: "",
      referenceCode: "",
      receivedVia: "",
      projectId: "",
      paymentMode: canRecordPayment ? "full" : "",
      ...(canRecordPayment ? { payment: { method: paymentMethods[0]?.code ?? "", amount: "", paymentDate: today, transactionRef: "" } } : {}),
    },
  });
  const values = useWatch({ control });

  const selectDonor = (next: Donor) => {
    setDonor(next);
    setValue("donorId", next.id, { shouldValidate: true, shouldDirty: true });
  };

  /** Full payment always equals the donation; an installment keeps what was typed. */
  const syncFullPayment = () => {
    if (choice === "full") setValue("payment.amount", getValues("amount"));
  };

  const choosePayment = (next: PayChoice) => {
    setChoice(next);
    setValue("paymentMode", next === "none" ? "" : next);
    if (next === "none") {
      unregister("payment");
      return;
    }
    const current = getValues("payment");
    setValue("payment", {
      method: current?.method || (paymentMethods[0]?.code ?? ""),
      // Full: the whole amount. Installment: start empty, the amount received now is typed.
      amount: next === "full" ? getValues("amount") : "",
      paymentDate: current?.paymentDate || getValues("donationDate") || today,
      transactionRef: current?.transactionRef ?? "",
    });
  };

  /** Client-side guard; the database trigger is still the authority (422 handled below). */
  const paymentWithinDonation = (): boolean => {
    if (!withPayment) return true;
    const total = parseMoney(getValues("amount"));
    const first = parseMoney(getValues("payment.amount") ?? "");
    if (total && first && first.gt(total)) {
      setError("payment.amount", { type: "max", message: "The payment cannot be more than the donation." }, { shouldFocus: true });
      return false;
    }
    if (choice === "installment" && total && first && first.eq(total)) {
      setError("payment.amount", { type: "max", message: "This is the whole donation: choose Full payment instead." }, { shouldFocus: true });
      return false;
    }
    return true;
  };

  const goNext = async () => {
    if (step === 1) syncFullPayment();
    const fields = step === 2 && !withPayment ? [] : (STEP_FIELDS[step] ?? []);
    const valid = fields.length === 0 ? true : await trigger([...fields], { shouldFocus: true });
    if (!valid) return;
    if (step === 2 && !paymentWithinDonation()) return;
    setStep((s) => Math.min(LAST_STEP, s + 1));
  };

  const submit = handleSubmit(
    async (body) => {
      if (!paymentWithinDonation()) {
        setStep(2);
        return;
      }
      try {
        const donation = await create.mutateAsync(body);
        toast.success(`Donation recorded as No. ${donation.recordNo}`, {
          description: `${formatMoney(donation.amount, donation.currency)} from ${donation.donorName}`,
          action: { label: "View", onClick: () => navigate(`/donations/${donation.id}`) },
        });
        onClose();
      } catch (error) {
        if (isApiError(error) && error.slug === "conflict" && withPayment) {
          setError("payment.transactionRef", { type: "server", message: DUPLICATE_REFERENCE_MESSAGE });
          setStep(2);
          return;
        }
        if (isApiError(error) && error.slug === "payment-exceeds-donation" && withPayment) {
          setError("payment.amount", { type: "server", message: "The payment cannot be more than the donation." });
          setStep(2);
          return;
        }
        if (applyProblemToForm(error, setError, ALL_FIELDS) > 0 && isApiError(error)) {
          const first = error.problem.errors?.map((e) => e.path.replace(/^body\./, "")).find((p) => ALL_FIELDS.some((f) => f === p));
          if (first) setStep(stepOfField(first));
          return;
        }
        toastProblem(error, "Couldn't record the donation");
      }
    },
    (invalid) => {
      // A field on an earlier step failed validation: take the user there.
      const paths = [
        ...Object.keys(invalid).filter((key) => key !== "payment"),
        ...Object.keys(invalid.payment ?? {}).map((key) => `payment.${key}`),
      ];
      const steps = paths.map(stepOfField);
      if (steps.length > 0) setStep(Math.min(...steps));
    },
  );

  const onFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    // Enter inside a field advances the wizard; only the review step really submits.
    if (step < LAST_STEP) {
      event.preventDefault();
      void goNext();
      return;
    }
    syncFullPayment();
    void submit(event);
  };

  const currency = (values.currency ?? DEFAULT_CURRENCY).toUpperCase();
  const campaignName = campaigns.data?.data.find((c) => c.id === values.campaignId)?.name;
  const project = openProjects.find((p) => p.id === values.projectId);
  const sourceLabel = donationSources.find((s) => s.code === values.source)?.label;
  const paidNow = choice === "full" ? values.amount : values.payment?.amount;
  const remainingAfter =
    withPayment && parseMoney(values.amount) && parseMoney(paidNow)
      ? Decimal.max(0, new Decimal(values.amount ?? "0").minus(new Decimal(paidNow ?? "0"))).toFixed(2)
      : null;

  return (
    <>
      <form onSubmit={onFormSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <SheetHeader>
          <SheetTitle>New donation</SheetTitle>
          <SheetDescription>Recorded the way the tracking sheet is filled in. The Record No is given when you save.</SheetDescription>
          <div className="mt-3">
            <Stepper step={step} />
          </div>
        </SheetHeader>

        <SheetBody className="flex flex-col gap-4">
          {step === 0 ? (
            <>
              <Field label="Donor" required error={errors.donorId ? "Select the donor this donation is from" : undefined}>
                {(fieldControl) => (
                  <DonorCombobox
                    {...fieldControl}
                    value={donor}
                    onChange={selectDonor}
                    onCreateRequested={canCreateDonor ? (name) => setDonorSheet({ open: true, name }) : undefined}
                  />
                )}
              </Field>
              {donor ? (
                <div className="rounded-input border border-border bg-muted/50 px-3 py-2.5 text-sm">
                  <p className="font-medium">
                    {donor.fullName} <CodeText className="ms-1 text-xs text-muted">{donor.donorCode}</CodeText>
                  </p>
                  <p className="text-xs text-muted">
                    {[donor.gender ? statusLabel(donor.gender, "gender") : null, donor.email, donor.phone, donor.city, donor.country].filter(Boolean).join(" · ") ||
                      "No contact details on file"}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-muted">
                  Search for an existing donor{canCreateDonor ? ", or create one from the bottom of the list" : ""}.
                </p>
              )}
              {unpaidNotice}
            </>
          ) : null}

          {step === 1 ? (
            <>
              {/* Opened from the donor's page the form starts here, so the notice is shown here too. */}
              {initialDonor ? unpaidNotice : null}
              <div className="grid gap-4 sm:grid-cols-[1fr_1fr_6rem]">
                <Field label="Date" required error={errors.donationDate?.message}>
                  {(fieldControl) => <Input {...fieldControl} type="date" {...register("donationDate")} />}
                </Field>
                <Field label="Amount" required error={errors.amount?.message}>
                  {(fieldControl) => (
                    <Input {...fieldControl} inputMode="decimal" autoComplete="off" autoFocus placeholder="0.00" className="tabular" {...register("amount")} />
                  )}
                </Field>
                <Field label="Currency" required error={errors.currency?.message}>
                  {(fieldControl) => (
                    <Input {...fieldControl} autoComplete="off" maxLength={3} spellCheck={false} className="font-mono uppercase" {...register("currency")} />
                  )}
                </Field>
              </div>

              {canAllocate ? (
                <Field
                  label="Project"
                  optional
                  error={errors.projectId?.message}
                  hint={
                    project
                      ? `Type: ${project.projectType}. The whole donation is allocated to this project.`
                      : "The whole donation is allocated to the project you choose. Leave empty to allocate later, or to split it."
                  }
                >
                  {(fieldControl) => (
                    <Select {...fieldControl} disabled={projectsQuery.isPending} {...register("projectId")}>
                      <option value="">{projectsQuery.isPending ? "Loading projects…" : "No project yet"}</option>
                      {openProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} · {p.projectCode}
                          {p.currency === currency ? "" : ` (${p.currency})`}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Source" optional error={errors.source?.message} hint="Where the donation came from">
                  {(fieldControl) => (
                    <Select {...fieldControl} {...register("source")}>
                      <option value="">Not recorded</option>
                      {donationSources.map((source) => (
                        <option key={source.code} value={source.code}>
                          {source.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Via HopeClub number" optional error={errors.receivedVia?.message} hint="The club number it came in through">
                  {(fieldControl) => <Input {...fieldControl} inputMode="tel" autoComplete="off" maxLength={40} className="tabular" {...register("receivedVia")} />}
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Beneficiary name" optional error={errors.beneficiaryName?.message} hint="Who it is given for or on behalf of">
                  {(fieldControl) => <Input {...fieldControl} autoComplete="off" maxLength={160} {...register("beneficiaryName")} />}
                </Field>
                <Field label="Reference code" optional error={errors.referenceCode?.message} hint="e.g. DN-02, WD-01">
                  {(fieldControl) => <Input {...fieldControl} autoComplete="off" spellCheck={false} maxLength={40} className="font-mono" {...register("referenceCode")} />}
                </Field>
              </div>
              <Field label="Purpose" optional error={errors.purpose?.message} hint="What the donor would like this to support. Printed on the receipt.">
                {(fieldControl) => <Textarea {...fieldControl} rows={2} maxLength={500} {...register("purpose")} />}
              </Field>
              <Field label="Notes" optional error={errors.notes?.message} hint="Internal remarks. Never printed on the receipt.">
                {(fieldControl) => <Textarea {...fieldControl} rows={2} maxLength={1000} {...register("notes")} />}
              </Field>
              <Field
                label="Campaign"
                optional
                error={errors.campaignId?.message}
                hint={campaigns.isError ? "Campaigns couldn't be loaded; you can still save without one." : undefined}
              >
                {(fieldControl) => (
                  <Select {...fieldControl} disabled={campaigns.isPending} {...register("campaignId")}>
                    <option value="">{campaigns.isPending ? "Loading campaigns…" : "No campaign"}</option>
                    {campaigns.data?.data.map((campaign) => (
                      <option key={campaign.id} value={campaign.id}>
                        {campaign.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </>
          ) : null}

          {step === 2 ? (
            canRecordPayment ? (
              <>
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1.5 text-sm font-medium">Payment mode</legend>
                  <PayOption
                    value="full"
                    selected={choice === "full"}
                    onSelect={choosePayment}
                    title="Full payment"
                    description={`The whole donation${parseMoney(values.amount) ? ` (${formatMoney(values.amount, currency)})` : ""} has been received.`}
                  />
                  <PayOption
                    value="installment"
                    selected={choice === "installment"}
                    onSelect={choosePayment}
                    title="Installment"
                    description="Part of it has been received now. The rest stays outstanding until further payments are recorded."
                  />
                  <PayOption
                    value="none"
                    selected={choice === "none"}
                    onSelect={choosePayment}
                    title="No payment yet"
                    description="Saved as a pledge. Payments can be recorded later."
                  />
                </fieldset>
                {withPayment ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label={choice === "full" ? `Amount (${currency})` : `Amount received now (${currency})`}
                      required
                      error={errors.payment?.amount?.message}
                      hint={choice === "full" ? "Always the whole donation" : undefined}
                    >
                      {(fieldControl) => (
                        <Input
                          {...fieldControl}
                          inputMode="decimal"
                          autoComplete="off"
                          readOnly={choice === "full"}
                          className={cn("tabular", choice === "full" && "bg-muted")}
                          {...register("payment.amount")}
                        />
                      )}
                    </Field>
                    <Field label="Date of payment" required error={errors.payment?.paymentDate?.message}>
                      {(fieldControl) => <Input {...fieldControl} type="date" max={today} {...register("payment.paymentDate")} />}
                    </Field>
                    <Field label="Paid via" required error={errors.payment?.method?.message}>
                      {(fieldControl) => (
                        <Select {...fieldControl} {...register("payment.method")}>
                          {paymentMethods.map((method) => (
                            <option key={method.code} value={method.code}>
                              {method.label}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label="Transaction ID" optional error={errors.payment?.transactionRef?.message}>
                      {(fieldControl) => (
                        <Input {...fieldControl} autoComplete="off" spellCheck={false} maxLength={120} className="font-mono" {...register("payment.transactionRef")} />
                      )}
                    </Field>
                  </div>
                ) : null}
                {remainingAfter !== null ? (
                  <p className="rounded-input border border-border bg-muted/50 px-3 py-2.5 text-sm">
                    <span className="text-muted">Outstanding amount after this payment: </span>
                    <span className="tabular font-semibold">{formatMoney(remainingAfter, currency)}</span>
                  </p>
                ) : null}
              </>
            ) : (
              <p className="rounded-input border border-border bg-muted/50 px-3 py-3 text-sm text-muted">
                Your role can record donations but not payments. This donation will be saved as a pledge; finance can record
                payments later.
              </p>
            )
          ) : null}

          {step === LAST_STEP ? (
            <>
              <dl className="divide-y divide-border rounded-card border border-border px-4">
                <ReviewRow label="Record No">Given when saved</ReviewRow>
                <ReviewRow label="Donor">
                  {donor ? (
                    <>
                      {donor.fullName} <CodeText className="ms-1 text-xs text-muted">{donor.donorCode}</CodeText>
                    </>
                  ) : (
                    "—"
                  )}
                </ReviewRow>
                <ReviewRow label="Date">{formatDate(values.donationDate)}</ReviewRow>
                <ReviewRow label="Amount">
                  <span className="tabular text-base">{formatMoney(values.amount, currency)}</span>
                </ReviewRow>
                <ReviewRow label="Project">
                  {project ? (
                    <>
                      {project.title}
                      <span className="block text-xs font-normal text-muted">{project.projectType} · whole donation allocated</span>
                    </>
                  ) : (
                    "Not allocated yet"
                  )}
                </ReviewRow>
                <ReviewRow label="Payment mode">
                  {choice === "none" ? "No payment yet — saved as a pledge" : statusLabel(choice, "payment_mode")}
                </ReviewRow>
                {withPayment && values.payment ? (
                  <ReviewRow label={choice === "full" ? "Payment" : "Received now"}>
                    <span className="tabular">{formatMoney(paidNow, currency)}</span>
                    <span className="block text-xs font-normal text-muted">
                      <PaymentMethodName code={values.payment.method ?? ""} /> · {formatDate(values.payment.paymentDate)}
                      {values.payment.transactionRef ? ` · ${values.payment.transactionRef}` : ""}
                    </span>
                  </ReviewRow>
                ) : null}
                {remainingAfter !== null ? (
                  <ReviewRow label="Outstanding amount">
                    <span className="tabular">{formatMoney(remainingAfter, currency)}</span>
                  </ReviewRow>
                ) : null}
                {/* A last look before saving: this is a NEW donation, on top of what is still owed. */}
                {unpaid.length > 0 ? (
                  <ReviewRow label="Still owed on earlier donations">
                    <span className="tabular">{outstandingSummary(unpaid)}</span>
                    <span className="block text-xs font-normal text-muted">
                      {unpaid.length === 1 ? "1 donation" : `${unpaid.length} donations`}, not changed by this one
                    </span>
                  </ReviewRow>
                ) : null}
                <ReviewRow label="Source">{sourceLabel ?? "—"}</ReviewRow>
                <ReviewRow label="Via HopeClub number">{values.receivedVia?.trim() || "—"}</ReviewRow>
                <ReviewRow label="Beneficiary name">{values.beneficiaryName?.trim() || "—"}</ReviewRow>
                <ReviewRow label="Reference code">{values.referenceCode?.trim() || "—"}</ReviewRow>
                <ReviewRow label="Purpose">{values.purpose?.trim() || "—"}</ReviewRow>
                <ReviewRow label="Notes">{values.notes?.trim() || "—"}</ReviewRow>
                <ReviewRow label="Campaign">{campaignName ?? "—"}</ReviewRow>
              </dl>
              {errors.root?.message ? <FieldError>{errors.root.message}</FieldError> : null}
              <p className="text-xs text-muted">
                You are recorded as the representative. Donations are never deleted; amounts can be corrected later, but not below what
                has been paid.
              </p>
            </>
          ) : null}
        </SheetBody>

        <SheetFooter className="justify-between">
          {step > 0 ? (
            <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={isSubmitting}>
              <ArrowLeft className="rtl:-scale-x-100" aria-hidden="true" />
              Back
            </Button>
          ) : (
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          )}
          {step < LAST_STEP ? (
            // Distinct keys: React must not morph the "Continue" button into the submit button
            // while its click is still being dispatched (that would submit the form at once).
            <Button key="next" onClick={() => void goNext()}>
              Continue
              <ArrowRight className="rtl:-scale-x-100" aria-hidden="true" />
            </Button>
          ) : (
            <Button key="save" type="submit" loading={isSubmitting}>
              <Check aria-hidden="true" />
              Save donation
            </Button>
          )}
        </SheetFooter>
      </form>

      {canCreateDonor ? (
        <DonorFormSheet
          open={donorSheet.open}
          onOpenChange={(open) => setDonorSheet((s) => ({ ...s, open }))}
          initialName={donorSheet.name}
          onSaved={selectDonor}
        />
      ) : null}
    </>
  );
}
