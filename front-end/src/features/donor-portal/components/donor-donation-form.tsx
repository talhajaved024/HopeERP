"use client";

import { useEffect, useRef, useState } from "react";
import { FormProvider, useForm, useFormContext, useFormState } from "react-hook-form";
import { ArrowLeft, ArrowRight, CheckCircle2, Send } from "lucide-react";
import {
  portalSubmitSchema,
  REFERENCE_USED,
  type DonationForm,
  type PortalSubmit,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
import {
  DonationStep,
  PaymentStep,
  ReviewStep,
  donationFields,
  paymentFields,
  giftDefaults,
  useGiftSteps,
  type GiftFields,
} from "@/features/donation-form/gift-steps";
import { useProofUpload } from "@/features/payment-proofs/proof-upload";
import { DONOR_HOME_URL, DONOR_LOGIN_URL } from "@/lib/donor-routes";
import { applyProblemToForm } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError, type ApiError } from "@/lib/problem";
import { presignDonorProof, submitDonation } from "../api";

const steps = ["donation", "payment", "review"] as const;
type Step = (typeof steps)[number];
const titles = { donation: "Donation", payment: "Payment", review: "Review and send" };
const fields = { donation: donationFields, payment: paymentFields };

function Thanks({ replay }: { replay: boolean }) {
  return (
    <div role="status" className="space-y-4 text-center">
      <CheckCircle2 className="mx-auto size-10 text-primary-text" aria-hidden="true" />
      <h1 className="font-display text-xl font-semibold text-heading">
        Thank you. We have received your donation details.
      </h1>
      {replay && (
        <FormAlert tone="info">
          We already received the first version of this form. Your changes were not sent.
        </FormAlert>
      )}
      <p>Our team will check your payment and confirm it. You can follow it here.</p>
      <Button asChild size="lg">
        <a href={DONOR_HOME_URL}>Back to my donations</a>
      </Button>
    </div>
  );
}

function Steps({ lists, done }: { lists: DonationForm; done: (replay: boolean) => void }) {
  const [step, go] = useState<Step>("donation");
  const [key] = useState(() => crypto.randomUUID());
  const [wait, setWait] = useState(0);
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState<ApiError>();
  const heading = useRef<HTMLHeadingElement>(null);
  const { control, handleSubmit, setValue, clearErrors, setError, getFieldState, trigger } =
    useFormContext<GiftFields, unknown, PortalSubmit>();
  const { isSubmitting, errors } = useFormState({ control });
  const { checkDonation, checkPayment } = useGiftSteps(lists);
  const index = steps.indexOf(step);

  function handleAccessError(error: unknown) {
    if (!isApiError(error)) return false;
    if (error.status === 401) window.location.replace(DONOR_LOGIN_URL);
    else if (error.status === 403 && error.slug === "donor-not-linked")
      window.location.replace(DONOR_HOME_URL);
    else if (error.status === 429) setWait(Math.max(1, error.retryAfter ?? 60));
    else return false;
    return true;
  }
  const proof = useProofUpload(
    async (body, signal) => {
      try {
        return await presignDonorProof(body, signal);
      } catch (error) {
        if (!signal.aborted) handleAccessError(error);
        throw new Error();
      }
    },
    (value) => {
      setValue("proofKey", value ?? "");
      clearErrors("proofKey");
    },
  );
  useEffect(() => {
    if (!wait) return;
    const timer = window.setTimeout(() => setWait(0), wait * 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);
  // The refused field must be mounted for React Hook Form to focus it.
  useEffect(() => {
    if (!refusal || step === "review") return;
    if (refusal.slug === REFERENCE_USED) {
      setError(
        "payment.transactionRef",
        {
          type: "server",
          message: refusal.problem.detail ?? "This reference number has already been used.",
        },
        { shouldFocus: true },
      );
    } else applyProblemToForm<GiftFields>(refusal, setError, fields[step]);
  }, [refusal, step, setError]);

  const send = handleSubmit(
    async (body) => {
      setFailed(false);
      try {
        await submitDonation(body, key);
        done(false);
      } catch (error) {
        if (handleAccessError(error)) return;
        if (proof.handleRefusal(error, "proofKey")) return go("payment");
        if (isApiError(error)) {
          if (error.status === 409 && error.slug === "idempotency-key-reused") return done(true);
          if (error.status === 409 && error.slug === REFERENCE_USED) {
            setRefusal(error);
            return go("payment");
          }
          if (error.status === 422) {
            for (const target of ["donation", "payment"] as const) {
              if (
                error.problem.errors?.some((issue) =>
                  fields[target].some((field) => field === issue.path.replace(/^body\./, "")),
                )
              ) {
                setRefusal(error);
                return go(target);
              }
            }
          }
        }
        setFailed(true);
      }
    },
    (invalid) =>
      go(invalid.payment || invalid.paymentMode || invalid.proofKey ? "payment" : "donation"),
  );
  const blocked =
    !!wait || isSubmitting || (step === "payment" && (proof.blocked || !!errors.proofKey));
  async function next() {
    if (blocked) return;
    setRefusal(undefined);
    if (step === "donation") {
      if (await checkDonation()) go("payment");
    } else if (step === "payment") {
      if (await checkPayment()) go("review");
    } else await send();
  }
  return (
    <form
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void next();
      }}
      onChange={(e) => {
        if (step === "review" || !(e.target instanceof HTMLElement)) return;
        const name = e.target.getAttribute("name");
        const field = fields[step].find((candidate) => candidate === name);
        if (field && getFieldState(field).invalid) void trigger(field);
      }}
      className="space-y-5 [&_input:not([type=file])]:h-11 [&_input]:text-base [&_button[role=combobox]]:h-11 [&_button[role=combobox]]:text-base [&_textarea]:text-base"
    >
      <header className="space-y-2">
        <p className="text-sm font-medium text-primary-text">
          Record a donation · Step {index + 1} of {steps.length}
        </p>
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-display text-2xl font-semibold text-heading outline-none"
        >
          {titles[step]}
        </h1>
      </header>
      {step === "donation" && <DonationStep lists={lists} />}
      {step === "payment" && <PaymentStep lists={lists} proof={proof} disabled={!!wait} />}
      {step === "review" && <ReviewStep lists={lists} fileName={proof.upload?.file.name} />}
      {failed && (
        <FormAlert>
          We couldn&apos;t confirm that your form was received. Please try sending it again.
        </FormAlert>
      )}
      {!!wait && <FormAlert>Too many tries. Please wait a few minutes.</FormAlert>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {index === 0 ? (
          <Button asChild variant="ghost">
            <a href={DONOR_HOME_URL}>Cancel</a>
          </Button>
        ) : (
          <Button
            variant="ghost"
            disabled={isSubmitting}
            onClick={() => {
              setRefusal(undefined);
              setFailed(false);
              go(step === "review" ? "payment" : "donation");
            }}
          >
            <ArrowLeft aria-hidden="true" /> Back
          </Button>
        )}
        <Button key={step} type="submit" className="h-11" loading={isSubmitting} disabled={blocked}>
          {step === "review" ? (
            <>
              Send donation <Send aria-hidden="true" />
            </>
          ) : (
            <>
              Continue <ArrowRight aria-hidden="true" />
            </>
          )}
        </Button>
      </div>
    </form>
  );
}

export function DonorDonationForm({ lists }: { lists: DonationForm }) {
  const [received, done] = useState<boolean>();
  const form = useForm<GiftFields, unknown, PortalSubmit>({
    defaultValues: giftDefaults(),
    resolver: schemaResolver(portalSubmitSchema),
  });
  if (received !== undefined) return <Thanks replay={received} />;
  return (
    <FormProvider {...form}>
      <Steps lists={lists} done={done} />
    </FormProvider>
  );
}
