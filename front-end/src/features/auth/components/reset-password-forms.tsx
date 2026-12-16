"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { Clock, LoaderCircle, MailCheck, ShieldCheck, TimerOff } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  forgotPasswordBodySchema,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RESET_TTL_MINUTES,
  resetPasswordBodySchema,
  type ForgotPasswordBody,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { isApiError } from "@/lib/problem";
import { checkResetToken, forgotPassword, resetPassword } from "@/features/auth/api";
import { PasswordInput } from "@/features/auth/components/password-input";

function BackToSignIn() {
  return (
    <p className="text-center text-sm">
      <Link href="/login" className="rounded-sm font-medium text-primary-text underline-offset-4 hover:underline">
        Back to sign in
      </Link>
    </p>
  );
}

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordBody>({
    resolver: zodResolver(forgotPasswordBodySchema),
    defaultValues: { email: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await forgotPassword(values);
      setSent(true);
    } catch (error) {
      // Same outcome whether or not the address exists; only transport problems surface.
      if (isApiError(error) && error.status === 429) {
        setFormError("Too many requests. Please wait a few minutes and try again.");
      } else if (isApiError(error) && error.status >= 400 && error.status < 500) {
        setSent(true);
      } else {
        setFormError("We couldn't send the request right now. Please try again.");
      }
    }
  });

  if (sent) {
    return (
      <div className="flex flex-col gap-4">
        {/* One answer for every address (never reveals who has an account), worded so it does not
            read as "a link was sent" when the address has none. */}
        <FormAlert tone="info" icon={<MailCheck aria-hidden="true" />} title="Request received">
          <p>
            If that address belongs to a staff account, we have emailed it a link to reset the password. The link
            works once and expires in {PASSWORD_RESET_TTL_MINUTES} minutes.
          </p>
          <p className="mt-2">
            If no account uses that address, nothing was sent. No email after a few minutes? Check the spelling, or
            ask an administrator.
          </p>
        </FormAlert>
        <BackToSignIn />
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Request a password reset link">
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      <Field label="Email" error={errors.email ? "Enter a valid email address" : undefined}>
        {(control) => (
          <Input
            {...control}
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            {...register("email")}
          />
        )}
      </Field>
      <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
        Email me a reset link
      </Button>
      <BackToSignIn />
    </form>
  );
}

// The shared schema is the contract; the confirmation field only exists in this form.
const newPasswordFormSchema = resetPasswordBodySchema
  .extend({ confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords do not match",
  });
type NewPasswordForm = z.infer<typeof newPasswordFormSchema>;

/** Where the link stands: still being checked, usable until `expiresAt` (ms; NaN = unknown), or gone. */
type LinkState = { kind: "checking" } | { kind: "usable"; expiresAt: number } | { kind: "expired" };

const remaining = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/**
 * The link is checked as the page opens, so an expired or already-used one says so at once
 * instead of after the user has typed a new password. While the form is open a countdown shows
 * how long the link still works, and the page switches to "expired" the moment it runs out.
 * The server checks again when the password is submitted: this is only for the user.
 */
export function NewPasswordForm({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const [link, setLink] = useState<LinkState>({ kind: "checking" });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let current = true;
    checkResetToken(token).then(
      ({ expiresAt }) => current && setLink({ kind: "usable", expiresAt: Date.parse(expiresAt) }),
      (error: unknown) => {
        if (!current) return;
        // 422: unknown, used or expired. Anything else (offline, rate limited): let the form
        // decide on submit rather than call a good link expired.
        setLink(isApiError(error) && error.status === 422 ? { kind: "expired" } : { kind: "usable", expiresAt: Number.NaN });
      },
    );
    return () => {
      current = false;
    };
  }, [token]);

  const expiresAt = link.kind === "usable" ? link.expiresAt : Number.NaN;
  useEffect(() => {
    if (Number.isNaN(expiresAt)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  // Success always wins: the countdown must not turn a finished reset into "expired".
  if (done) return <ResetDone />;
  if (link.kind === "checking") {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted">
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        Checking your reset link…
      </p>
    );
  }
  if (link.kind === "expired" || now >= expiresAt) return <ExpiredLink />;
  return <NewPasswordFields token={token} msLeft={expiresAt - now} onDone={() => setDone(true)} />;
}

function ResetDone() {
  return (
    <div className="flex flex-col gap-4">
      <FormAlert tone="success" icon={<ShieldCheck aria-hidden="true" />} title="Password updated">
        You have been signed out on all devices. Sign in with your new password.
      </FormAlert>
      <Button asChild size="lg">
        <Link href="/login">Go to sign in</Link>
      </Button>
    </div>
  );
}

function ExpiredLink() {
  return (
    <div className="flex flex-col gap-4">
      <FormAlert icon={<TimerOff aria-hidden="true" />} title="This link has expired">
        Reset links work for {PASSWORD_RESET_TTL_MINUTES} minutes and only once. Request a new one and use it straight away.
      </FormAlert>
      <Button asChild size="lg">
        <Link href="/reset-password">Request a new link</Link>
      </Button>
      <BackToSignIn />
    </div>
  );
}

function NewPasswordFields({ token, msLeft, onDone }: { token: string; msLeft: number; onDone: () => void }) {
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<NewPasswordForm>({
    resolver: zodResolver(newPasswordFormSchema),
    defaultValues: { token, password: "", confirmPassword: "" },
  });

  const onSubmit = handleSubmit(async ({ password }) => {
    setFormError(null);
    try {
      await resetPassword({ token, password });
      onDone();
    } catch (error) {
      if (isApiError(error) && error.status === 422) {
        const passwordError = error.problem.errors?.find((e) => e.path.replace(/^body\./, "") === "password");
        if (passwordError) {
          setError("password", { type: "server", message: passwordError.message }, { shouldFocus: true });
          return;
        }
        setFormError(
          error.problem.detail ??
            "This reset link is invalid or has expired, or the password is too weak. Request a new link and try again.",
        );
        return;
      }
      if (isApiError(error) && error.status === 429) {
        setFormError("Too many attempts. Please wait a few minutes and try again.");
        return;
      }
      setFormError("We couldn't reset the password right now. Please try again.");
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Choose a new password">
      {Number.isNaN(msLeft) ? null : (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <Clock className="size-4" aria-hidden="true" />
          This link works for another <span className="tabular font-medium text-fg">{remaining(msLeft)}</span>.
        </p>
      )}
      {formError || errors.token ? (
        <FormAlert>
          {formError ?? "This reset link is invalid or has expired. Request a new one."}{" "}
          <Link href="/reset-password" className="font-semibold underline underline-offset-4">
            Request a new link
          </Link>
        </FormAlert>
      ) : null}
      <Field
        label="New password"
        error={errors.password?.message}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters. Avoid passwords you use elsewhere.`}
      >
        {(control) => <PasswordInput {...control} autoComplete="new-password" autoFocus {...register("password")} />}
      </Field>
      <Field label="Confirm new password" error={errors.confirmPassword?.message}>
        {(control) => <PasswordInput {...control} autoComplete="new-password" {...register("confirmPassword")} />}
      </Field>
      <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
        Set new password
      </Button>
      <BackToSignIn />
    </form>
  );
}
