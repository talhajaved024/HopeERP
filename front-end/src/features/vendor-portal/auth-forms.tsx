"use client";

import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import {
  PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, vendorLoginSchema, vendorSetupCheckSchema, vendorSetupSchema,
  type VendorLogin, type VendorSetup, type VendorSetupCheck, type VendorSetupCheckResult,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/features/auth/components/password-input";
import { applyProblemToForm } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError } from "@/lib/problem";
import { vendorRequest } from "@/lib/vendor-client";

const panel = "mx-auto mt-4 grid w-full max-w-md gap-4 p-5 sm:mt-14 sm:p-7";
const heading = "font-display text-xl font-semibold text-heading";
const link = "block py-3 text-center text-sm font-medium text-primary-text underline-offset-4 hover:underline";
const input = "h-12 text-base";
const badCode = "Check your Vendor ID and code, or ask HOPE Club for a new code.";

function problem(error: unknown) {
  if (isApiError(error) && error.status === 429)
    return error.retryAfter ? `Please try again in ${error.retryAfter} seconds.` : "Please wait before trying again.";
  return "We couldn’t connect. Please try again.";
}

export function VendorLoginForm() {
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<VendorLogin>({
    resolver: schemaResolver(vendorLoginSchema),
  });
  const submit = handleSubmit(async body => {
    try {
      await vendorRequest("/auth/login", { method: "POST", body });
      window.location.replace("/vendor");
    } catch (error) {
      setError("root", { message: isApiError(error) && error.status === 401
        ? "We couldn’t sign you in. Check your Vendor ID and password." : problem(error) });
    }
  });
  return (
    <Card className={panel}>
      <h1 className={heading}>Vendor sign in</h1>
      <form className="grid gap-4" method="post" onSubmit={submit} noValidate>
        {errors.root && <FormAlert>{errors.root.message}</FormAlert>}
        <Field label="Vendor ID" required error={errors.vendorCode?.message}>
          {control => <Input {...control} {...register("vendorCode")} className={input} autoComplete="username" placeholder="VN-000012" />}
        </Field>
        <Field label="Password" required error={errors.password?.message}>
          {control => <PasswordInput {...control} {...register("password")} className="h-12 pe-11 text-base" autoComplete="current-password" />}
        </Field>
        <Button type="submit" className="h-12" loading={isSubmitting}>Sign in</Button>
      </form>
      <p className="border-t border-border pt-4 text-center text-sm">First time here, or forgot your password?{" "}
        <a className={link} href="/vendor/setup">Use the code from HOPE Club.</a>
      </p>
    </Card>
  );
}

type Checked = VendorSetupCheck & Pick<VendorSetupCheckResult, "name">;

export function VendorSetupForm() {
  const [checked, setChecked] = useState<Checked>();
  const checking = useRef(false);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<VendorSetupCheck>({
    resolver: schemaResolver(vendorSetupCheckSchema),
  });
  function invalidCode() {
    setChecked(undefined);
    setError("code", { message: badCode });
  }
  const submit = (event: React.FormEvent<HTMLFormElement>) => handleSubmit(async body => {
    if (checking.current) return;
    checking.current = true;
    try {
      const { name } = await vendorRequest<VendorSetupCheckResult>("/auth/setup/check", { method: "POST", body });
      setChecked({ ...body, name });
    } catch (error) {
      if (isApiError(error) && error.status === 422) invalidCode();
      else setError("root", { message: problem(error) });
    } finally {
      checking.current = false;
    }
  })(event);
  return (
    <Card className={panel}>
      {checked ? <ChoosePassword checked={checked} invalidCode={invalidCode} /> : (
        <>
          <h1 className={heading}>Use your sign-in code</h1>
          <form className="grid gap-4" method="post" onSubmit={submit} noValidate>
            {errors.root && <FormAlert>{errors.root.message}</FormAlert>}
            <Field label="Vendor ID" required error={errors.vendorCode?.message}>
              {control => <Input {...control} {...register("vendorCode")} className={input} autoComplete="username" placeholder="VN-000012" />}
            </Field>
            <Field label="Setup code" required hint="Each code allows 5 tries. Check it before you continue." error={errors.code?.message}>
              {control => <Input {...control} {...register("code")} autoComplete="one-time-code" spellCheck={false}
                className="h-12 font-mono text-base uppercase" placeholder="ABCD-EFGH" />}
            </Field>
            <Button type="submit" loading={isSubmitting} className="h-12">Continue</Button>
          </form>
        </>
      )}
      <a className={link} href="/vendor/login">Back to sign in</a>
    </Card>
  );
}

function ChoosePassword({ checked, invalidCode }: { checked: Checked; invalidCode: () => void }) {
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<VendorSetup>({
    resolver: schemaResolver(vendorSetupSchema), defaultValues: { vendorCode: checked.vendorCode, code: checked.code },
  });
  const submit = handleSubmit(async body => {
    try {
      await vendorRequest("/auth/setup", { method: "POST", body });
      window.location.replace("/vendor");
    } catch (error) {
      if (applyProblemToForm(error, setError, ["password", "confirmPassword"])) return;
      if (isApiError(error) && error.status === 422) invalidCode();
      else setError("root", { message: problem(error) });
    }
  });
  return (
    <form className="grid gap-4" method="post" onSubmit={submit} noValidate>
      <h1 className={heading}>Welcome, {checked.name}. Choose a password</h1>
      {errors.root && <FormAlert>{errors.root.message}</FormAlert>}
      <Field required label="New password" error={errors.password?.message}
        hint={`Use ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters. Avoid passwords you use elsewhere.`}>
        {control => <PasswordInput {...control} {...register("password")} className="h-12 pe-11 text-base" autoComplete="new-password" />}
      </Field>
      <Field required label="Confirm password" error={errors.confirmPassword?.message}>
        {control => <PasswordInput {...control} {...register("confirmPassword")} className="h-12 pe-11 text-base" autoComplete="new-password" />}
      </Field>
      <Button type="submit" loading={isSubmitting} className="h-12">Set password and sign in</Button>
    </form>
  );
}
