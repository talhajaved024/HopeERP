"use client";

import { useState } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useForm } from "react-hook-form";
import {
  donorSetupCheckSchema,
  donorSetupSchema,
  PASSWORD_MIN_LENGTH,
  type DonorSetup,
  type DonorSetupCheckResult,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/features/auth/components/password-input";
import { tooManyRequests } from "@/features/donor-auth/api";
import { donorPost } from "@/lib/donor-client";
import { DONOR_HOME_URL, DONOR_LOGIN_URL } from "@/lib/donor-routes";
import { formatDateTime } from "@/lib/format";
import { applyProblemToForm } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";

// Both stages share a form. Password fields stay empty until the code is checked.
const firstStep = donorSetupCheckSchema.extend({ password: z.string(), confirmPassword: z.string() });

export function DonorSetupForm() {
  const [checked, setChecked] = useState<DonorSetupCheckResult | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm<DonorSetup>({
    resolver: checked
      ? zodResolver(donorSetupSchema, undefined, { raw: true })
      : zodResolver(firstStep, undefined, { raw: true }),
    defaultValues: { donorCode: "", code: "", password: "", confirmPassword: "" },
  });
  const back = () => {
    resetField("password");
    resetField("confirmPassword");
    setChecked(null);
  };
  const submit = handleSubmit(async (values) => {
    try {
      if (!checked) {
        setChecked(
          await donorPost<DonorSetupCheckResult>("/auth/setup/check", {
            donorCode: values.donorCode,
            code: values.code,
          }),
        );
        return;
      }
      await donorPost("/auth/setup", values);
      window.location.assign(DONOR_HOME_URL);
    } catch (error) {
      if (isApiError(error) && error.problem.errors?.some((e) => e.path.endsWith("code") || e.path === "donorCode"))
        back();
      if (!applyProblemToForm(error, setError, ["code", "password", "confirmPassword", "donorCode"])) {
        setError("root", { message: tooManyRequests(error) ?? "We couldn't set up your account. Please try again." });
      }
    }
  });

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <h1 className="font-display text-xl font-semibold tracking-tight [overflow-wrap:anywhere]" aria-live="polite">
        {checked ? "Welcome, " + checked.fullName : "Set up your donor account"}
      </h1>
      {errors.root && <FormAlert>{errors.root.message}</FormAlert>}
      {checked ? (
        <div key="password" className="grid gap-4">
          <p className="text-sm text-muted">Your code works until {formatDateTime(checked.expiresAt)}.</p>
          <Field
            label="New password"
            error={errors.password?.message}
            hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          >
            {(control) => (
              <PasswordInput {...control} autoFocus autoComplete="new-password" {...register("password")} />
            )}
          </Field>
          <Field label="Repeat password" error={errors.confirmPassword?.message}>
            {(control) => <PasswordInput {...control} autoComplete="new-password" {...register("confirmPassword")} />}
          </Field>
        </div>
      ) : (
        <fieldset key="code" className="grid gap-4" disabled={isSubmitting}>
          <Field label="Donor ID" error={errors.donorCode?.message}>
            {(control) => (
              <Input {...control} autoComplete="username" placeholder="DN-000123" {...register("donorCode")} />
            )}
          </Field>
          <Field label="Setup code" error={errors.code?.message}>
            {(control) => (
              <Input
                {...control}
                autoComplete="one-time-code"
                spellCheck={false}
                placeholder="ABCD-EFGH"
                {...register("code")}
              />
            )}
          </Field>
        </fieldset>
      )}
      <Button type="submit" loading={isSubmitting}>
        {checked ? "Create password" : "Continue"}
      </Button>
      {checked && (
        <Button variant="secondary" disabled={isSubmitting} onClick={back}>
          Use another code
        </Button>
      )}
      <Link className="text-center text-sm text-primary-text hover:underline" href={DONOR_LOGIN_URL}>
        Back to sign in
      </Link>
    </form>
  );
}
