"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, KeyRound, LoaderCircle, ShieldCheck, Smartphone } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { mfaBodySchema, type MfaBody, type MfaEnrollResponse } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { OtpInput } from "@/components/ui/otp-input";
import { isApiError } from "@/lib/problem";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { markSessionFresh } from "@/lib/bff-client";
import { nextOrDefault } from "@/lib/safe-next";
import { enrollMfa, verifyMfa } from "@/features/auth/api";
import { mfaErrorMessage } from "@/features/auth/messages";
import { clearPendingMfa, getPendingMfa, type PendingMfa } from "@/features/auth/mfa-ticket";

/** "JBSWY3DPEHPK3PXP" → "JBSW Y3DP EHPK 3PXP" */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  } catch {
    toast.error("Couldn't copy — select the text and copy it manually.");
  }
}

function ExpiredNotice() {
  return (
    <div className="flex flex-col gap-4">
      <FormAlert tone="warning" title="This sign-in step has expired">
        For your security the verification step is only valid for a few minutes and does not survive a page reload.
        Please sign in again.
      </FormAlert>
      <Button asChild size="lg">
        <Link href="/login">Back to sign in</Link>
      </Button>
    </div>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <FormAlert tone="warning" icon={<KeyRound aria-hidden="true" />} title="Save your recovery codes">
        Each code works once if you lose your authenticator. They will not be shown again.
      </FormAlert>
      <ul
        aria-label="Recovery codes"
        className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-input border border-border bg-muted px-4 py-3 font-mono text-sm"
      >
        {codes.map((code) => (
          <li key={code} className="tracking-wide select-all">
            {code}
          </li>
        ))}
      </ul>
      <Button variant="secondary" onClick={() => void copyText(codes.join("\n"), "Recovery codes")}>
        <Copy aria-hidden="true" />
        Copy codes
      </Button>
      <label className="flex cursor-pointer items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-[var(--primary-solid)]"
        />
        <span>I have saved these codes somewhere safe.</span>
      </label>
      <Button size="lg" disabled={!saved} onClick={onDone}>
        Continue to the portal
      </Button>
    </div>
  );
}

function EnrollmentDetails({ data }: { data?: MfaEnrollResponse }) {
  return (
    <ol className="flex list-none flex-col gap-3 text-sm">
      <li>
        <p>
          Open an authenticator app (Google Authenticator, Microsoft Authenticator…) and{" "}
          <strong>scan this QR code</strong>.
        </p>
        <div className="mx-auto mt-3 w-fit rounded-card border border-border bg-white p-3">
          {data ? (
            <Image
              src={data.qrCode}
              alt="QR code to add HOPE Club ERP to your authenticator app"
              unoptimized
              loading="eager"
              width={184}
              height={184}
            />
          ) : (
            <div role="status" aria-label="Preparing QR code">
              <Skeleton className="size-[184px]" />
            </div>
          )}
        </div>
      </li>
      <li>
        {data ? (
          <details>
            <summary className="cursor-pointer rounded-sm py-1 font-medium text-primary-text hover:underline">
              Can&apos;t scan it? Enter a setup key instead
            </summary>
            <p>Type this key (time-based, 6 digits):</p>
            <div className="mt-2 flex items-center gap-2 rounded-input border border-border bg-muted px-3 py-2">
              <code
                className="min-w-0 flex-1 font-mono text-[15px] tracking-wider break-all select-all"
                data-testid="mfa-secret"
              >
                {groupSecret(data.secret)}
              </code>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Copy setup key"
                onClick={() => void copyText(data.secret, "Setup key")}
              >
                <Copy aria-hidden="true" />
              </Button>
            </div>
            <a
              href={data.otpauthUrl}
              className="mt-2 inline-flex items-center gap-1.5 rounded-sm text-[13px] font-medium text-primary-text underline-offset-4 hover:underline"
            >
              <Smartphone className="size-3.5" aria-hidden="true" />
              On this device? Open in your authenticator app
            </a>
          </details>
        ) : (
          <Skeleton className="h-7 w-5/6" />
        )}
      </li>
      <li>Enter the 6-digit code the app shows.</li>
    </ol>
  );
}

export function MfaFlow({ next }: { next?: string | null }) {
  const router = useRouter();
  // Read once: the ticket lives in memory only (see mfa-ticket.ts).
  const [pending] = useState<PendingMfa | null>(() => getPendingMfa());
  const [formError, setFormError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const [recovery, setRecovery] = useState(false);
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [retryAfter, setRetryAfter] = useState(0);
  const verifying = useRef(false);

  useEffect(() => {
    if (!retryAfter) return;
    const timer = window.setTimeout(() => {
      setRetryAfter(0);
      setFormError(null);
      setAttempt((value) => value + 1);
    }, retryAfter * 1000);
    return () => window.clearTimeout(timer);
  }, [retryAfter]);

  // useQuery (not an effect) so React StrictMode's double mount cannot enrol twice.
  const enrollment = useQuery({
    queryKey: ["auth", "mfa-enroll", pending?.ticket],
    queryFn: () => enrollMfa(pending?.ticket ?? ""),
    enabled: Boolean(pending?.enrollmentRequired),
    staleTime: Number.POSITIVE_INFINITY,
    // A refetch would replace the secret the user just scanned.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    gcTime: 0,
    retry: false,
  });

  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    formState: { errors },
  } = useForm<Pick<MfaBody, "code">>({
    resolver: zodResolver(mfaBodySchema.pick({ code: true })),
    defaultValues: { code: "" },
  });

  const code = useWatch({ control, name: "code" });

  const finish = () => {
    clearPendingMfa();
    markSessionFresh();
    router.replace(nextOrDefault(next));
  };

  if (recoveryCodes) return <RecoveryCodes codes={recoveryCodes} onDone={finish} />;
  if (!pending) return <ExpiredNotice />;

  const enrolling = pending.enrollmentRequired;
  // After enrolment the API issues a NEW ticket, which is the one to confirm with.
  const ticket = enrolling ? enrollment.data?.ticket : pending.ticket;

  const onSubmit = (event?: FormEvent<HTMLFormElement>) =>
    handleSubmit(async ({ code }) => {
      if (!ticket || verifying.current || retryAfter) return;
      verifying.current = true;
      setChecking(true);
      setFormError(null);
      try {
        const result = await verifyMfa({ ticket, code });
        if (result.recoveryCodes && result.recoveryCodes.length > 0) {
          clearPendingMfa();
          markSessionFresh();
          setRecoveryCodes(result.recoveryCodes);
          return;
        }
        finish();
      } catch (error) {
        verifying.current = false;
        setChecking(false);
        reset({ code: "" });
        setFormError(mfaErrorMessage(error));
        if (isApiError(error) && error.status === 429 && error.retryAfter) {
          setRetryAfter(error.retryAfter);
        }
        // Remount the empty inputs so focus and the error animation restart together.
        setAttempt((value) => value + 1);
      }
    })(event);

  if (enrolling && enrollment.isError) {
    return (
      <div className="flex flex-col gap-4">
        <FormAlert title="We couldn't start authenticator setup">Please sign in again to retry.</FormAlert>
        <Button asChild size="lg">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Two-step verification">
      {enrolling ? (
        <>
          <FormAlert tone="info" icon={<ShieldCheck aria-hidden="true" />} title="Set up two-step verification">
            Your role requires an authenticator app. This takes about a minute.
          </FormAlert>
          <EnrollmentDetails data={enrollment.data} />
        </>
      ) : null}

      {formError && <FormAlert>{formError}</FormAlert>}

      {recovery ? (
        <Field label="Recovery code" error={errors.code?.message} hint="Enter one of the codes you saved during setup.">
          {(field) => (
            <Input
              key={attempt}
              {...field}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              maxLength={11}
              disabled={checking || !!retryAfter}
              placeholder="abcde-12345"
              className="h-12 text-center font-mono text-lg tracking-widest"
              {...register("code")}
            />
          )}
        </Field>
      ) : (
        <>
          {!enrolling && <p className="text-sm">Enter the 6-digit code from your authenticator app.</p>}
          <OtpInput
            key={attempt}
            autoFocus={!enrolling || attempt > 0}
            disabled={!ticket || checking || !!retryAfter}
            invalid={!!formError && !retryAfter}
            onChange={(value) => {
              setFormError(null);
              setValue("code", value);
            }}
            onComplete={() => void onSubmit()}
          />
        </>
      )}

      {checking && (
        <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted">
          <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Checking…
        </p>
      )}
      {!enrolling && (
        <button
          type="button"
          className="self-center rounded-sm py-1 text-sm font-medium text-primary-text hover:underline disabled:opacity-60"
          disabled={checking || !!retryAfter}
          onClick={() => {
            reset({ code: "" });
            setFormError(null);
            setRecovery(!recovery);
          }}
        >
          {recovery ? "Use the authenticator app" : "Use a recovery code instead"}
        </button>
      )}
      <Button
        type="submit"
        size="lg"
        disabled={!ticket || checking || !!retryAfter || (!recovery && code.length !== 6)}
        className="w-full"
      >
        <Check aria-hidden="true" />
        Verify
      </Button>

      <p className="text-center text-sm">
        <Link
          href="/login"
          onClick={() => clearPendingMfa()}
          className="rounded-sm font-medium text-primary-text underline-offset-4 hover:underline"
        >
          Use a different account
        </Link>
      </p>
    </form>
  );
}
