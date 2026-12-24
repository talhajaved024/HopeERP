"use client";

import { SearchableSelect } from "@/components/ui/combobox";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Controller,
  useFormContext,
  useFormState,
  useWatch,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
} from "react-hook-form";
import {
  DEFAULT_CURRENCY,
  projectTypesFor,
  type DonationForm,
  type LookupOption,
  type PortalSubmit,
} from "@hope/shared";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ProofUploadField, type useProofUpload } from "@/features/payment-proofs/proof-upload";
import { formatDate, formatMoney, parseMoney, todayIsoDate } from "@/lib/format";
import type { ReactNode } from "react";

// Both entry points supply the same fields through FormProvider. Contact details,
// authentication, upload address and submission belong to the parent form.
export type GiftFields = Required<PortalSubmit>;
export const donationFields = [
  "amount",
  "currency",
  "projectNameCode",
  "projectTypeCode",
  "purpose",
  "beneficiaryName",
] as const;
export const paymentFields = [
  "paymentMode",
  "payment.method",
  "payment.amount",
  "payment.paymentDate",
  "payment.transactionRef",
  "proofKey",
] as const;

export function giftDefaults(): GiftFields {
  return {
    amount: "",
    currency: DEFAULT_CURRENCY,
    projectNameCode: "",
    projectTypeCode: "",
    purpose: "",
    beneficiaryName: "",
    paymentMode: "full",
    proofKey: "",
    payment: { method: "", amount: "", paymentDate: todayIsoDate(), transactionRef: "" },
  };
}

export function optionLabel(options: LookupOption[], code?: string) {
  return options.find((option) => option.code === code)?.label;
}
export function choiceOptions(options: LookupOption[]) {
  return options.map(({ code, label }) => (
    <option value={code} key={code}>
      {label}
    </option>
  ));
}

function typesFor(lists: DonationForm, code: string) {
  return projectTypesFor(lists, optionLabel(lists.projectNames, code) ?? "") ?? [];
}

export function useGiftSteps(lists: DonationForm) {
  const { getValues, setValue, setError, trigger } = useFormContext<GiftFields>();
  async function checkDonation() {
    if (!(await trigger([...donationFields], { shouldFocus: true }))) return false;
    const values = getValues();
    if (typesFor(lists, values.projectNameCode).length && !values.projectTypeCode) {
      setError("projectTypeCode", { message: "Choose a project type" }, { shouldFocus: true });
      return false;
    }
    if (values.paymentMode === "full") setValue("payment.amount", values.amount);
    return true;
  }
  async function checkPayment() {
    if (!(await trigger([...paymentFields], { shouldFocus: true }))) return false;
    const { paymentMode, amount, payment } = getValues();
    const total = parseMoney(amount);
    if (paymentMode === "installment" && total && parseMoney(payment.amount)?.gte(total)) {
      setError(
        "payment.amount",
        { message: "Enter less than the donation amount for an installment." },
        { shouldFocus: true },
      );
      return false;
    }
    return true;
  }
  return { checkDonation, checkPayment };
}

// Continue validates one step without submitting. A popup selection does not
// bubble a native change to the form, so recheck an existing error here too.
export function StepController<T extends FieldValues, Name extends FieldPath<T>>({
  render,
  ...props
}: ControllerProps<T, Name>) {
  const { getFieldState, trigger } = useFormContext<T>();
  return (
    <Controller
      {...props}
      render={(state) =>
        render({
          ...state,
          field: {
            ...state.field,
            onChange: (next: string) => {
              state.field.onChange(next);
              if (getFieldState(state.field.name).invalid) void trigger(state.field.name);
            },
          },
        })
      }
    />
  );
}

export function DonationStep({ lists }: { lists: DonationForm }) {
  const { register, control, setValue, clearErrors } = useFormContext<GiftFields>();
  const { errors } = useFormState({ control });
  const types = typesFor(lists, useWatch({ control, name: "projectNameCode" }));
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3">
        <Field label="Amount" required error={errors.amount?.message}>
          {(c) => (
            <Input
              {...c}
              inputMode="decimal"
              placeholder="0.00"
              className="tabular"
              {...register("amount")}
            />
          )}
        </Field>
        <Field label="Currency" required error={errors.currency?.message}>
          {(c) => (
            <Input
              {...c}
              maxLength={3}
              spellCheck={false}
              className="font-mono uppercase"
              {...register("currency")}
            />
          )}
        </Field>
      </div>
      <Field label="Project" optional error={errors.projectNameCode?.message}>
        {(c) => (
          <StepController
            name="projectNameCode"
            control={control}
            render={({ field }) => (
              <SearchableSelect
                {...c}
                {...field}
                onChange={(value) => {
                  field.onChange(value);
                  setValue("projectTypeCode", "");
                  clearErrors("projectTypeCode");
                }}
              >
                <option value="">No preference</option>
                {choiceOptions(lists.projectNames)}
              </SearchableSelect>
            )}
          />
        )}
      </Field>
      {!!types.length && (
        <Field label="Project type" required error={errors.projectTypeCode?.message}>
          {(c) => (
            <StepController
              name="projectTypeCode"
              control={control}
              render={({ field }) => (
                <SearchableSelect {...c} {...field}>
                  <option value="">Choose a project type</option>
                  {choiceOptions(types)}
                </SearchableSelect>
              )}
            />
          )}
        </Field>
      )}
      <Field label="Purpose" optional error={errors.purpose?.message}>
        {(c) => <Textarea {...c} rows={2} maxLength={500} {...register("purpose")} />}
      </Field>
      <Field label="Given on behalf of" optional error={errors.beneficiaryName?.message}>
        {(c) => <Input {...c} maxLength={160} {...register("beneficiaryName")} />}
      </Field>
    </>
  );
}

export function PaymentStep({
  lists,
  proof,
  disabled,
}: {
  lists: DonationForm;
  proof: ReturnType<typeof useProofUpload>;
  disabled?: boolean;
}) {
  const { register, control, getValues, setValue, clearErrors } = useFormContext<GiftFields>();
  const { errors } = useFormState({ control });
  const full = useWatch({ control, name: "paymentMode" }) === "full";
  return (
    <>
      <Field label="Payment mode" required error={errors.paymentMode?.message}>
        {(c) => (
          <StepController
            name="paymentMode"
            control={control}
            render={({ field }) => (
              <Select
                {...c}
                {...field}
                onChange={(value) => {
                  field.onChange(value);
                  setValue("payment.amount", value === "full" ? getValues("amount") : "");
                  clearErrors("payment.amount");
                }}
              >
                {choiceOptions(lists.paymentModes)}
              </Select>
            )}
          />
        )}
      </Field>
      <Field label="Paid via" required error={errors.payment?.method?.message}>
        {(c) => (
          <StepController
            name="payment.method"
            control={control}
            render={({ field }) => (
              <Select {...c} {...field}>
                <option value="">Choose a payment method</option>
                {choiceOptions(lists.paymentMethods)}
              </Select>
            )}
          />
        )}
      </Field>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Field
          label={`Amount paid (${getValues("currency").toUpperCase()})`}
          required
          error={errors.payment?.amount?.message}
        >
          {(c) => (
            <Input
              {...c}
              inputMode="decimal"
              className="tabular read-only:bg-muted"
              readOnly={full}
              {...register("payment.amount")}
            />
          )}
        </Field>
        <Field
          label="Payment date"
          required
          error={
            errors.payment?.paymentDate?.type === "server"
              ? errors.payment.paymentDate.message
              : errors.payment?.paymentDate && "Enter a valid payment date."
          }
        >
          {(c) => (
            <StepController
              name="payment.paymentDate"
              control={control}
              render={({ field }) => <DatePicker {...c} required {...field} />}
            />
          )}
        </Field>
      </div>
      <Field
        label="Reference No."
        required
        hint="The reference or transaction number printed on your payment receipt."
        error={errors.payment?.transactionRef?.message}
      >
        {(c) => (
          <Input
            {...c}
            maxLength={120}
            spellCheck={false}
            className="font-mono"
            {...register("payment.transactionRef")}
          />
        )}
      </Field>
      <ProofUploadField
        proof={proof}
        required
        disabled={disabled}
        error={errors.proofKey && !proof.upload ? "Add your payment proof." : errors.proofKey?.message}
      />
    </>
  );
}

export function ReviewLine({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="flex justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-end font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function ReviewStep({
  lists,
  fileName,
  children,
}: {
  lists: DonationForm;
  fileName?: string;
  children?: ReactNode;
}) {
  const { getValues } = useFormContext<GiftFields>();
  const values = getValues();
  const { payment } = values;
  const currency = values.currency.trim().toUpperCase();
  return (
    <>
      <dl className="divide-y divide-border text-sm">
        {children}
        <ReviewLine label="Amount">{formatMoney(values.amount, currency)}</ReviewLine>
        <ReviewLine label="Project">{optionLabel(lists.projectNames, values.projectNameCode)}</ReviewLine>
        <ReviewLine label="Project type">
          {optionLabel(lists.projectTypes, values.projectTypeCode)}
        </ReviewLine>
        <ReviewLine label="Purpose">{values.purpose}</ReviewLine>
        <ReviewLine label="Given on behalf of">{values.beneficiaryName}</ReviewLine>
        <ReviewLine label="Payment mode">{optionLabel(lists.paymentModes, values.paymentMode)}</ReviewLine>
        <ReviewLine label="Paid via">{optionLabel(lists.paymentMethods, payment.method)}</ReviewLine>
        <ReviewLine label="Amount paid">{formatMoney(payment.amount, currency)}</ReviewLine>
        <ReviewLine label="Payment date">{formatDate(payment.paymentDate)}</ReviewLine>
        <ReviewLine label="Reference No.">{payment.transactionRef}</ReviewLine>
        <ReviewLine label="Payment proof">{fileName}</ReviewLine>
      </dl>
      <p className="text-sm text-muted">Our team will check your payment before recording the donation.</p>
    </>
  );
}
