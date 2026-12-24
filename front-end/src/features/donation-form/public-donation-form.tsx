"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  FormProvider,
  useForm,
  useFormContext,
  useFormState,
  useWatch,
  type FieldPath,
} from "react-hook-form";
import { ArrowLeft, ArrowRight, CheckCircle2, Send } from "lucide-react";
import {
  DONATION_FORM_API,
  DONATION_FORM_CLOSED,
  REFERENCE_USED,
  formOpenSchema,
  formPhoneSchema,
  formSubmitSchema,
  type DonationForm,
  type FormPhoneResult,
  type FormSubmit,
  type FormSubmitted,
  type ImagePresigned,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useProofUpload } from "@/features/payment-proofs/proof-upload";
import { bffPost } from "@/lib/bff-client";
import { applyProblemToForm } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError, type ApiError } from "@/lib/problem";
import {
  DonationStep,
  StepController,
  PaymentStep,
  ReviewStep,
  ReviewLine,
  choiceOptions,
  optionLabel,
  useGiftSteps,
  donationFields,
  paymentFields,
  giftDefaults,
  type GiftFields,
} from "./gift-steps";

const limitedMessage = "Too many tries. Please wait a few minutes.";
const titles = {
  phone: "Phone number",
  details: "Your details",
  donation: "Donation",
  payment: "Payment",
  review: "Review and send",
};
type Step = keyof typeof titles;
type Draft = GiftFields & Pick<FormSubmit, "token" | "phone" | "donor">;
const fields = {
  phone: ["phone"],
  details: ["donor.fullName", "donor.gender", "donor.email", "donor.city", "donor.country"],
  donation: donationFields,
  payment: paymentFields,
} as const satisfies Record<Exclude<Step, "review">, readonly FieldPath<Draft>[]>;

function Details({ lists }: { lists: DonationForm }) {
  const { register, control } = useFormContext<Draft>();
  const {
    errors: { donor },
  } = useFormState({ control });
  return (
    <>
      <Field label="Full name" required error={donor?.fullName?.message}>
        {(c) => (
          <Input {...c} maxLength={160} autoComplete="name" {...register("donor.fullName")} />
        )}
      </Field>
      <Field label="Gender" optional error={donor?.gender?.message}>
        {(c) => (
          <StepController
            name="donor.gender"
            control={control}
            render={({ field }) => (
              <Select {...c} {...field}>
                <option value="">Prefer not to say</option>
                {choiceOptions(lists.genders)}
              </Select>
            )}
          />
        )}
      </Field>
      <Field label="Email" optional error={donor?.email?.message}>
        {(c) => <Input {...c} type="email" autoComplete="email" {...register("donor.email")} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="City" optional error={donor?.city?.message}>
          {(c) => (
            <Input
              {...c}
              maxLength={120}
              autoComplete="address-level2"
              {...register("donor.city")}
            />
          )}
        </Field>
        <Field
          label="Country"
          optional
          hint="2-letter code, e.g. PK"
          error={donor?.country?.message}
        >
          {(c) => (
            <Input
              {...c}
              maxLength={2}
              autoComplete="country"
              className="uppercase"
              {...register("donor.country")}
            />
          )}
        </Field>
      </div>
    </>
  );
}

function Thanks({ another, replay }: { another: () => void; replay: boolean }) {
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
      <p>Our team will check your payment and confirm it.</p>
      <p className="text-sm leading-relaxed">
        You can follow your donation in the donor portal at{" "}
        <a href="/login?as=donor" className="font-medium text-primary-text underline">
          hope.brandmatrix.net
        </a>
        : choose the <strong>Donor</strong> tab. If you don&apos;t have an active donor account, ask
        our representative for one.
      </p>
      <Button size="lg" onClick={another}>
        Send another donation
      </Button>
    </div>
  );
}

type HandleError = (error: unknown) => boolean;

function Wizard({
  token,
  lists,
  waiting,
  onError,
  done,
}: {
  token: string;
  lists: DonationForm;
  waiting: boolean;
  onError: HandleError;
  done: (replay: boolean) => void;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [step, go] = useState<Step>("phone");
  const [match, setMatch] = useState<FormPhoneResult>();
  const [phoneFailed, setPhoneFailed] = useState(false);
  const [refusal, setRefusal] = useState<ApiError>();
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const {
    register,
    control,
    getValues,
    getFieldState,
    setValue,
    unregister,
    trigger,
    setError,
    clearErrors,
    handleSubmit,
  } = useFormContext<Draft, unknown, FormSubmit>();
  const { errors, isSubmitting } = useFormState({ control });
  const { checkDonation, checkPayment } = useGiftSteps(lists);
  const phone = useWatch({ control, name: "phone" });
  const plausible =
    formPhoneSchema.shape.phone.safeParse(phone).success && phone.replace(/\D/g, "").length >= 7;
  const proof = useProofUpload(
    async (body, signal) => {
      try {
        return await bffPost<ImagePresigned>(
          DONATION_FORM_API + "/proof-uploads",
          { ...body, token },
          { signal },
        );
      } catch (error) {
        if (!signal.aborted) onError(error);
        // Avoid exposing infrastructure or storage errors on a public screen.
        throw new Error();
      }
    },
    (key) => {
      setValue("proofKey", key ?? "");
      clearErrors("proofKey");
    },
  );

  useEffect(() => {
    heading.current?.focus();
  }, [step]);
  // Wait for the target step to register its inputs before focusing a refused field.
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
    } else {
      applyProblemToForm<Draft>(refusal, setError, fields[step]);
    }
  }, [refusal, step, setError]);
  useEffect(() => {
    if (step !== "phone" || match || phoneFailed || waiting || !plausible) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const result = await bffPost<FormPhoneResult>(
          DONATION_FORM_API + "/phone",
          { token, phone },
          { signal },
        );
        if (signal.aborted || getValues("phone") !== phone) return;
        if (result.registered) unregister("donor");
        setMatch(result);
      } catch (error) {
        if (signal.aborted || getValues("phone") !== phone) return;
        if (!onError(error)) setPhoneFailed(true);
      }
    }, 600);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [step, match, phoneFailed, waiting, plausible, phone, token, getValues, unregister, onError]);

  const registered = match?.registered;
  const greeting =
    registered && (match.greetingName ? "Welcome back, " + match.greetingName : "Welcome back!");
  const steps: Step[] = registered
    ? ["phone", "donation", "payment", "review"]
    : ["phone", "details", "donation", "payment", "review"];
  const index = steps.indexOf(step);
  const next = async () => {
    if (waiting || isSubmitting) return;
    setRefusal(undefined);
    if (step === "phone") {
      if (!plausible) {
        setError("phone", { message: "Enter a valid phone number." }, { shouldFocus: true });
      } else if (match) go(registered ? "donation" : "details");
    } else if (step === "details") {
      if (await trigger([...fields.details], { shouldFocus: true })) go("donation");
    } else if (step === "donation") {
      if (await checkDonation()) go("payment");
    } else if (step === "payment" && !proof.blocked && !errors.proofKey && (await checkPayment()))
      go("review");
  };

  const send = handleSubmit(
    async (body) => {
      setFailed(false);
      try {
        await bffPost<FormSubmitted>(DONATION_FORM_API + "/submissions", body, {
          idempotencyKey: key,
        });
        done(false);
      } catch (error) {
        if (onError(error)) return;
        if (proof.handleRefusal(error, "proofKey")) {
          go("payment");
          return;
        }
        if (isApiError(error)) {
          if (error.status === 409 && error.slug === REFERENCE_USED) {
            setRefusal(error);
            go("payment");
            return;
          }
          if (error.status === 409 && error.slug === "idempotency-key-reused") return done(true);
          if (error.status === 422) {
            for (const name of ["phone", "details", "donation", "payment"] as const) {
              if (
                error.problem.errors?.some((issue) =>
                  fields[name].some((field) => field === issue.path.replace(/^body\./, "")),
                )
              ) {
                setRefusal(error);
                if (name === "details" && registered)
                  setMatch({ registered: false, greetingName: null });
                if (name === "phone") setMatch(undefined);
                go(name);
                return;
              }
            }
          }
        }
        setFailed(true);
      }
    },
    (invalid) => {
      if (invalid.phone) go("phone");
      else if (invalid.donor) go("details");
      else if (invalid.payment || invalid.proofKey || invalid.paymentMode) go("payment");
      else go("donation");
    },
  );
  const donor = useWatch({ control, name: "donor" });
  const checking = step === "phone" && plausible && !match && !phoneFailed && !waiting;
  return (
    <form
      noValidate
      autoComplete="off"
      onChange={(event) => {
        // Continue validates one step without submitting the form. Recheck only
        // a field that has already shown an error as the donor corrects it.
        if (step === "review" || step === "phone" || !(event.target instanceof HTMLElement)) return;
        const name = event.target.getAttribute("name");
        const field = fields[step].find((candidate) => candidate === name);
        if (field && getFieldState(field).invalid) void trigger(field);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (waiting || isSubmitting) return;
        if (step === "review") void send(event);
        else void next();
      }}
      className="space-y-5 [&_input:not([type=file])]:h-11 [&_input]:text-base [&_button[role=combobox]]:h-11 [&_button[role=combobox]]:text-base [&_textarea]:text-base"
    >
      <header className="space-y-2">
        <div className="flex items-center gap-3">
          <p className="text-sm font-medium text-primary-text">
            Step {index + 1}
            {step !== "phone" && " of " + steps.length}
          </p>
          <div className="flex flex-1 gap-1" aria-hidden="true">
            {steps.map((name, i) => (
              <span
                key={name}
                className={
                  i <= index
                    ? "h-1 flex-1 rounded-full bg-primary-solid"
                    : "h-1 flex-1 rounded-full bg-border"
                }
              />
            ))}
          </div>
        </div>
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-display text-2xl font-semibold text-heading outline-none"
        >
          {titles[step]}
        </h1>
        {step === "phone" && (
          <p className="text-sm text-muted">
            Enter your number so we can check if you&apos;ve donated before.
          </p>
        )}
        {step === "donation" && greeting && (
          <p className="font-medium text-primary-text">{greeting}</p>
        )}
      </header>
      {step === "phone" && (
        <>
          <Field
            label="Phone number"
            required
            hint="With or without the country code, like 0300 1234567 or +92 300 1234567."
            error={errors.phone?.message}
          >
            {(c) => (
              <Input
                {...c}
                type="tel"
                autoComplete="tel"
                maxLength={20}
                {...register("phone", {
                  onChange: () => {
                    setMatch(undefined);
                    setPhoneFailed(false);
                    clearErrors("phone");
                  },
                })}
              />
            )}
          </Field>
          <div role="status" className="text-sm font-medium text-primary-text">
            {checking ? "Checking your number…" : greeting}
          </div>
          {phoneFailed && (
            <FormAlert>We couldn&apos;t check your number. Please try again.</FormAlert>
          )}
        </>
      )}
      {step === "details" && <Details lists={lists} />}
      {step === "donation" && <DonationStep lists={lists} />}
      {step === "payment" && <PaymentStep lists={lists} proof={proof} disabled={waiting} />}
      {step === "review" && (
        <ReviewStep lists={lists} fileName={proof.upload?.file.name}>
          <ReviewLine label="Phone number">{phone}</ReviewLine>
          <ReviewLine label="Full name">{donor?.fullName}</ReviewLine>
          <ReviewLine label="Gender">{optionLabel(lists.genders, donor?.gender)}</ReviewLine>
          <ReviewLine label="Email">{donor?.email}</ReviewLine>
          <ReviewLine label="City">{donor?.city}</ReviewLine>
          <ReviewLine label="Country">{donor?.country?.toUpperCase()}</ReviewLine>
        </ReviewStep>
      )}
      {failed && (
        <FormAlert>
          We couldn&apos;t confirm that your form was received. Please try sending it again.
        </FormAlert>
      )}
      {waiting && <FormAlert>{limitedMessage}</FormAlert>}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
        {index > 0 && (
          <Button
            size="lg"
            className="h-11"
            variant="ghost"
            disabled={isSubmitting}
            onClick={() => {
              setFailed(false);
              setRefusal(undefined);
              go(steps[index - 1] ?? "phone");
            }}
          >
            <ArrowLeft aria-hidden="true" /> Back
          </Button>
        )}
        {step === "phone" && phoneFailed ? (
          <Button size="lg" onClick={() => setPhoneFailed(false)}>
            Retry
          </Button>
        ) : (
          <Button
            key={step}
            size="lg"
            type="submit"
            loading={isSubmitting}
            disabled={
              waiting || checking || (step === "payment" && (proof.blocked || !!errors.proofKey))
            }
            className="ms-auto h-11"
          >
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
        )}
      </div>
    </form>
  );
}

function OpenForm({ token, another }: { token: string; another: () => void }) {
  const [lists, setLists] = useState<DonationForm>();
  const [closed, setClosed] = useState(false);
  const [wait, setWait] = useState(0);
  const [failed, setFailed] = useState(false);
  const [received, setReceived] = useState<boolean>();
  const form = useForm<Draft, unknown, FormSubmit>({
    defaultValues: { ...giftDefaults(), token, phone: "" },
    resolver: schemaResolver(formSubmitSchema),
  });
  const onError = useCallback((error: unknown) => {
    if (!isApiError(error)) return false;
    if (error.status === 404 && error.slug === DONATION_FORM_CLOSED) setClosed(true);
    else if (error.status === 429) setWait(Math.max(1, error.retryAfter ?? 60));
    else return false;
    return true;
  }, []);
  useEffect(() => {
    if (!wait) return;
    const timer = window.setTimeout(() => setWait(0), wait * 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);
  useEffect(() => {
    if (closed || lists || failed || wait) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      bffPost<DonationForm>(DONATION_FORM_API + "/open", { token }, { signal })
        .then((result) => {
          if (!signal.aborted) setLists(result);
        })
        .catch((error) => {
          if (!signal.aborted && !onError(error)) setFailed(true);
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [closed, lists, failed, wait, token, onError]);
  if (closed) return <Closed />;
  if (received !== undefined) return <Thanks replay={received} another={another} />;
  if (lists)
    return (
      <FormProvider {...form}>
        <Wizard lists={lists} token={token} waiting={!!wait} onError={onError} done={setReceived} />
      </FormProvider>
    );
  if (wait) return <FormAlert>{limitedMessage}</FormAlert>;
  if (failed)
    return (
      <div className="space-y-4">
        <FormAlert>We couldn&apos;t open the donation form. Please try again.</FormAlert>
        <Button onClick={() => setFailed(false)}>Retry</Button>
      </div>
    );
  return (
    <div role="status" aria-label="Opening donation form" className="space-y-4">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-12" />
    </div>
  );
}

function Closed() {
  return (
    <p role="alert">This link is no longer active. Please ask our representative for a new one.</p>
  );
}

export function PublicDonationForm({ token }: { token: string }) {
  const [round, start] = useState(0);
  if (!formOpenSchema.safeParse({ token }).success) return <Closed />;
  return <OpenForm key={round} token={token} another={() => start(round + 1)} />;
}
