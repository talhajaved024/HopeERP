"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { loginBodySchema, type LoginBody } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { markSessionFresh } from "@/lib/bff-client";
import { nextOrDefault, sanitizeNext } from "@/lib/safe-next";
import { login } from "@/features/auth/api";
import { PasswordInput } from "@/features/auth/components/password-input";
import { loginErrorMessage } from "@/features/auth/messages";
import { setPendingMfa } from "@/features/auth/mfa-ticket";

export function LoginForm({ next }: { next?: string | null }) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginBody>({
    resolver: zodResolver(loginBodySchema),
    defaultValues: { email: "", password: "" },
  });

  const safeNext = sanitizeNext(next);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await login(values);
      if (result.mfaRequired) {
        setPendingMfa(result.ticket, result.enrollmentRequired);
        router.push(safeNext ? `/mfa?next=${encodeURIComponent(safeNext)}` : "/mfa");
        return;
      }
      markSessionFresh();
      router.replace(nextOrDefault(safeNext));
    } catch (error) {
      setFormError(loginErrorMessage(error));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Sign in">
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
            placeholder="you@hopeclub.org"
            {...register("email")}
          />
        )}
      </Field>

      <Field label="Password" error={errors.password ? "Enter your password" : undefined}>
        {(control) => <PasswordInput {...control} autoComplete="current-password" {...register("password")} />}
      </Field>

      <Button type="submit" size="lg" loading={isSubmitting} className="mt-1 w-full">
        Sign in
      </Button>

      <p className="text-center text-sm">
        <Link
          href="/reset-password"
          className="rounded-sm font-medium text-primary-text underline-offset-4 hover:underline"
        >
          Forgot your password?
        </Link>
      </p>
    </form>
  );
}
