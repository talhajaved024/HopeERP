"use client";

import { useState } from "react";
import Link from "next/link";
import type { z } from "zod";
import { schemaResolver } from "@/lib/form-resolver";
import { MailCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { donorEmailSchema, donorLoginSchema, type DonorLogin } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { DONOR_FORGOT_URL, DONOR_HOME_URL, DONOR_REGISTER_URL } from "@/lib/donor-routes";
import { PasswordInput } from "@/features/auth/components/password-input";
import { donorLogin, donorLoginError, donorResendVerification, isEmailNotVerified } from "@/features/donor-auth/api";
import { GoogleButton, OrDivider } from "@/features/donor-auth/components/google-button";

// Give the shared preprocessor a typed form input.
const loginFormSchema = donorLoginSchema as z.ZodType<DonorLogin, DonorLogin>;

const linkClass = "rounded-sm font-medium text-primary-text underline-offset-4 hover:underline";

export function DonorLoginForm({ googleEnabled }: { googleEnabled: boolean }) {
  const [formError, setFormError] = useState<string | null>(null);
  /** The address of an account that still has to be confirmed. */
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<DonorLogin>({ resolver: schemaResolver(loginFormSchema), defaultValues: { identifier: "", password: "" } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setUnconfirmed(null);
    setResent(false);
    try {
      await donorLogin(values);
      // A full page load: the new session cookies decide what the server renders.
      window.location.assign(DONOR_HOME_URL);
    } catch (error) {
      if (isEmailNotVerified(error) && donorEmailSchema.safeParse({ email: values.identifier }).success) setUnconfirmed(values.identifier);
      else setFormError(donorLoginError(error));
    }
  });

  const resend = async () => {
    if (!unconfirmed) return;
    // The answer is the same whatever happens, so there is nothing to report but "sent".
    await donorResendVerification(unconfirmed).catch(() => undefined);
    setResent(true);
  };

  return (
    <div className="flex flex-col gap-4">
      {googleEnabled ? (
        <>
          <GoogleButton />
          <OrDivider />
        </>
      ) : null}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Donor sign in">
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {unconfirmed ? (
          <FormAlert tone="info" title="Confirm your email address first" icon={<MailCheck aria-hidden="true" />}>
            <p>Open the link we emailed to {unconfirmed}, then sign in.</p>
            {resent ? (
              <p className="mt-1 font-medium">We sent the link again.</p>
            ) : (
              <Button variant="link" className="mt-1" onClick={() => void resend()}>
                Send the link again
              </Button>
            )}
          </FormAlert>
        ) : null}

        <Field label="Email or Donor ID" error={errors.identifier?.message}>
          {(control) => (
            <Input
              {...control}
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="you@example.com or DN-000123"
              {...register("identifier")}
            />
          )}
        </Field>

        <Field label="Password" error={errors.password ? "Enter your password" : undefined}>
          {(control) => <PasswordInput {...control} autoComplete="current-password" {...register("password")} />}
        </Field>

        <Button type="submit" size="lg" loading={isSubmitting} className="mt-1 w-full">
          Sign in
        </Button>
      </form>

      <p className="text-center text-sm">
        <Link href={DONOR_FORGOT_URL} className={linkClass}>
          Forgot your password?
        </Link>
      </p>
      <p className="text-center text-sm text-muted">
        Got a setup code from HOPE Club?{" "}
        <Link href="/donor/setup" className={linkClass}>Set up your account</Link>
      </p>
      <p className="border-t border-border pt-4 text-center text-sm text-muted">
        New here?{" "}
        <Link href={DONOR_REGISTER_URL} className={linkClass}>
          Create a donor account
        </Link>
      </p>
    </div>
  );
}
