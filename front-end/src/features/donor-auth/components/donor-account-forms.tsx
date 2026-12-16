"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { Clock, LoaderCircle, MailCheck, ShieldCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  DONOR_VERIFY_TTL_HOURS,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RESET_TTL_MINUTES,
  donorEmailSchema,
  donorRegisterSchema,
  donorResetPasswordSchema,
  type DonorEmail,
  type DonorRegister,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { DONOR_FORGOT_URL, DONOR_HOME_URL, DONOR_LOGIN_URL, DONOR_REGISTER_URL } from "@/lib/donor-routes";
import { isApiError } from "@/lib/problem";
import { PasswordInput } from "@/features/auth/components/password-input";
import {
  donorCheckLink,
  donorForgotPassword,
  donorRegister,
  donorResetPassword,
  donorVerifyEmail,
  fieldMessage,
  tooManyRequests,
} from "@/features/donor-auth/api";
import { GoogleButton, OrDivider } from "@/features/donor-auth/components/google-button";

const linkClass = "rounded-sm font-medium text-primary-text underline-offset-4 hover:underline";
const TRY_AGAIN = "We couldn't do that right now. Please try again.";

function BackToSignIn() {
  return (
    <p className="text-center text-sm">
      <Link href={DONOR_LOGIN_URL} className={linkClass}>
        Back to donor sign in
      </Link>
    </p>
  );
}

function CheckInbox({ email, children }: { email: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <FormAlert tone="success" title="Check your inbox" icon={<MailCheck aria-hidden="true" />}>
        {children} <span className="font-medium">{email}</span>.
      </FormAlert>
      <BackToSignIn />
    </div>
  );
}

// ---------- Emailed links: checked as the page opens --------------------

/** Where a link stands: still being checked, usable (`msLeft`; NaN = could not be checked), or gone. */
type LinkState = { kind: "checking" } | { kind: "usable"; msLeft: number } | { kind: "expired" };

/**
 * Asks the API about the link when the page opens, so an expired or already-used one says so at
 * once instead of after a password has been typed, and counts down while the page stays open: the
 * form is replaced by "expired" the moment the time is up. The server checks again when the form
 * is sent; this is only so the page tells the truth.
 */
export function useEmailLink(token: string, purpose: "verify" | "reset"): LinkState {
  const [checked, setChecked] = useState<{ kind: "checking" } | { kind: "usable"; expiresAt: number } | { kind: "expired" }>({ kind: "checking" });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let current = true;
    donorCheckLink({ token, purpose }).then(
      ({ expiresAt }) => current && setChecked({ kind: "usable", expiresAt: Date.parse(expiresAt) }),
      (error: unknown) => {
        if (!current) return;
        // 422: unknown, used or expired. Anything else (offline, rate limited): let the form decide
        // when it is sent, rather than call a good link expired.
        setChecked(isApiError(error) && error.status === 422 ? { kind: "expired" } : { kind: "usable", expiresAt: Number.NaN });
      },
    );
    return () => {
      current = false;
    };
  }, [token, purpose]);

  const expiresAt = checked.kind === "usable" ? checked.expiresAt : Number.NaN;
  useEffect(() => {
    if (Number.isNaN(expiresAt)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  if (checked.kind !== "usable") return checked;
  if (now >= expiresAt) return { kind: "expired" };
  return { kind: "usable", msLeft: expiresAt - now };
}

/** "4:59" for the last hour, "23 h 12 min" before that. */
export function timeLeft(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function CheckingLink() {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted">
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      Checking your link…
    </p>
  );
}

function LinkCountdown({ msLeft }: { msLeft: number }) {
  if (Number.isNaN(msLeft)) return null;
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted">
      <Clock className="size-4" aria-hidden="true" />
      This link works for another <span className="tabular font-medium text-fg">{timeLeft(msLeft)}</span>.
    </p>
  );
}

// ---------- Create an account ------------------------------------------

export function DonorRegisterForm({ googleEnabled }: { googleEnabled: boolean }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<DonorRegister>({
    resolver: zodResolver(donorRegisterSchema),
    defaultValues: { fullName: "", email: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await donorRegister(values);
      setSentTo(values.email);
    } catch (error) {
      const password = fieldMessage(error, "password");
      if (password) setError("password", { message: password });
      else setFormError(tooManyRequests(error) ?? TRY_AGAIN);
    }
  });

  if (sentTo) {
    return (
      <CheckInbox email={sentTo}>
        To finish, open the link we just sent (it works for {DONOR_VERIFY_TTL_HOURS} hours) and enter your password. If you already have an
        account, the email says so instead. Sent to
      </CheckInbox>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {googleEnabled ? (
        <>
          <GoogleButton label="Sign up with Google" />
          <OrDivider />
        </>
      ) : null}
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Create a donor account">
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <Field label="Full name" error={errors.fullName?.message}>
          {(control) => <Input {...control} autoComplete="name" autoFocus {...register("fullName")} />}
        </Field>
        <Field
          label="Email"
          error={errors.email ? "Enter a valid email address" : undefined}
          hint="Use the address HOPE Club has for you, and your past donations will appear in your account."
        >
          {(control) => (
            <Input {...control} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...register("email")} />
          )}
        </Field>
        <Field label="Password" error={errors.password?.message} hint={`At least ${PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.`}>
          {(control) => <PasswordInput {...control} autoComplete="new-password" {...register("password")} />}
        </Field>
        <Button type="submit" size="lg" loading={isSubmitting} className="mt-1 w-full">
          Create account
        </Button>
      </form>
      <p className="border-t border-border pt-4 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href={DONOR_LOGIN_URL} className={linkClass}>
          Sign in
        </Link>
      </p>
    </div>
  );
}

// ---------- Confirm the email address ----------------------------------

const passwordOnly = z.object({ password: z.string().min(1) });

export function DonorVerifyForm({ token }: { token: string }) {
  const link = useEmailLink(token, "verify");
  const [formError, setFormError] = useState<string | null>(null);
  const [dead, setDead] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<{ password: string }>({ resolver: zodResolver(passwordOnly), defaultValues: { password: "" } });

  const onSubmit = handleSubmit(async ({ password }) => {
    setFormError(null);
    try {
      await donorVerifyEmail({ token, password });
      window.location.assign(DONOR_HOME_URL);
    } catch (error) {
      const wrongPassword = fieldMessage(error, "password");
      if (wrongPassword) setError("password", { message: wrongPassword });
      else if (fieldMessage(error, "token")) setDead(true);
      else setFormError(tooManyRequests(error) ?? TRY_AGAIN);
    }
  });

  if (link.kind === "checking") return <CheckingLink />;
  if (dead || link.kind === "expired") {
    return (
      <div className="flex flex-col gap-5">
        <FormAlert tone="warning" title="This link has expired or was already used">
          If you have already confirmed your address, just sign in. Otherwise sign in with your email and password and choose &ldquo;Send the
          link again&rdquo;.
        </FormAlert>
        <BackToSignIn />
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Confirm your email address">
      <LinkCountdown msLeft={link.msLeft} />
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      <Field label="Password" error={errors.password?.message ?? undefined} hint="The password you chose when you created the account.">
        {(control) => <PasswordInput {...control} autoComplete="current-password" autoFocus {...register("password")} />}
      </Field>
      <Button type="submit" size="lg" loading={isSubmitting} className="mt-1 w-full">
        <ShieldCheck aria-hidden="true" />
        Confirm and sign in
      </Button>
      <p className="text-center text-sm">
        <Link href={DONOR_FORGOT_URL} className={linkClass}>
          Forgot your password?
        </Link>
      </p>
    </form>
  );
}

// ---------- Forgotten password -----------------------------------------

export function DonorForgotForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<DonorEmail>({ resolver: zodResolver(donorEmailSchema), defaultValues: { email: "" } });

  const onSubmit = handleSubmit(async ({ email }) => {
    setFormError(null);
    try {
      await donorForgotPassword(email);
      setSentTo(email);
    } catch (error) {
      setFormError(tooManyRequests(error) ?? TRY_AGAIN);
    }
  });

  if (sentTo) {
    // One answer for every address (the page must not reveal who has an account), worded so it
    // does not read as "a link was sent" when the address has none.
    return (
      <div className="flex flex-col gap-5">
        <FormAlert tone="info" title="Request received" icon={<MailCheck aria-hidden="true" />}>
          <p>
            If <span className="font-medium">{sentTo}</span> has a donor account, we have emailed it a reset link. The link works once, for{" "}
            {PASSWORD_RESET_TTL_MINUTES} minutes.
          </p>
          <p className="mt-2">
            If no donor account uses this address, nothing was sent. No email after a few minutes? Check the spelling, or{" "}
            <Link href={DONOR_REGISTER_URL} className={linkClass}>
              create a donor account
            </Link>
            .
          </p>
        </FormAlert>
        <BackToSignIn />
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Reset your password">
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      <Field label="Email" error={errors.email ? "Enter a valid email address" : undefined}>
        {(control) => (
          <Input {...control} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} autoFocus {...register("email")} />
        )}
      </Field>
      <Button type="submit" size="lg" loading={isSubmitting} className="mt-1 w-full">
        Send reset link
      </Button>
      <BackToSignIn />
    </form>
  );
}

const newPassword = donorResetPasswordSchema.pick({ password: true });

export function DonorResetForm({ token }: { token: string }) {
  const link = useEmailLink(token, "reset");
  const [done, setDone] = useState(false);
  const [dead, setDead] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<{ password: string }>({ resolver: zodResolver(newPassword), defaultValues: { password: "" } });

  const onSubmit = handleSubmit(async ({ password }) => {
    setFormError(null);
    try {
      await donorResetPassword({ token, password });
      setDone(true);
    } catch (error) {
      const weak = fieldMessage(error, "password");
      if (weak) setError("password", { message: weak });
      else if (fieldMessage(error, "token")) setDead(true);
      else setFormError(tooManyRequests(error) ?? TRY_AGAIN);
    }
  });

  if (done) {
    return (
      <div className="flex flex-col gap-5">
        <FormAlert tone="success" title="Your password has been changed" icon={<ShieldCheck aria-hidden="true" />}>
          You have been signed out everywhere. Sign in with your new password.
        </FormAlert>
        <BackToSignIn />
      </div>
    );
  }
  // Success is checked first (above): the countdown must never turn a finished reset into "expired".
  if (link.kind === "checking") return <CheckingLink />;
  if (dead || link.kind === "expired") {
    return (
      <div className="flex flex-col gap-5">
        <FormAlert tone="warning" title="This link has expired or was already used">
          Reset links work once and for {PASSWORD_RESET_TTL_MINUTES} minutes.
        </FormAlert>
        <p className="text-center text-sm">
          <Link href={DONOR_FORGOT_URL} className={linkClass}>
            Request a new link
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Choose a new password">
      <LinkCountdown msLeft={link.msLeft} />
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      <Field label="New password" error={errors.password?.message} hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
        {(control) => <PasswordInput {...control} autoComplete="new-password" autoFocus {...register("password")} />}
      </Field>
      <Button type="submit" size="lg" loading={isSubmitting} className="mt-1 w-full">
        Change password
      </Button>
      <p className="text-center text-sm text-muted">
        Remembered it?{" "}
        <Link href={DONOR_LOGIN_URL} className={linkClass}>
          Sign in
        </Link>{" "}
        or{" "}
        <Link href={DONOR_REGISTER_URL} className={linkClass}>
          create an account
        </Link>
        .
      </p>
    </form>
  );
}
