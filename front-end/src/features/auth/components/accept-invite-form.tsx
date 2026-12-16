"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  inviteAcceptSchema,
  inviteCheckSchema,
  PASSWORD_MIN_LENGTH,
  STAFF_INVITE_TTL_MINUTES,
  type InviteStatus,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { markSessionFresh } from "@/lib/bff-client";
import { isApiError } from "@/lib/problem";
import { acceptInvite, checkInvite } from "../api";
import { setPendingMfa } from "../mfa-ticket";
import { PasswordInput } from "./password-input";

const schema = inviteAcceptSchema
  .extend({ confirmPassword: z.string() })
  .refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords don't match",
  });
const rateLimit = "Too many attempts. Please wait a few minutes and try again.";
const heading = "font-display text-xl font-semibold tracking-tight wrap-anywhere";
type LinkState = "checking" | "expired" | "limited" | "failed" | InviteStatus;

function invalidToken(error: unknown) {
  return (
    isApiError(error) && error.status === 422 && error.problem.errors?.some((e) => /^(body\.)?token$/.test(e.path))
  );
}

export function AcceptInviteForm({ token }: { token: string }) {
  const [link, setLink] = useState<LinkState>("checking");
  useEffect(() => {
    if (link !== "checking") return;
    let current = true;
    async function check() {
      const parsed = inviteCheckSchema.safeParse({ token });
      if (!parsed.success) return setLink("expired");
      try {
        const status = await checkInvite(parsed.data);
        if (current) setLink(Date.parse(status.expiresAt) <= Date.now() ? "expired" : status);
      } catch (error) {
        if (current)
          setLink(invalidToken(error) ? "expired" : isApiError(error) && error.status === 429 ? "limited" : "failed");
      }
    }
    // Skip a discarded mount (including the development Strict Mode probe).
    queueMicrotask(() => {
      if (current) void check();
    });
    return () => {
      current = false;
    };
  }, [link, token]);

  if (link === "checking")
    return (
      <p role="status" className="text-sm text-muted">
        Checking your invitation…
      </p>
    );
  if (link === "expired")
    return (
      <div className="flex flex-col gap-4">
        <h1 className={heading}>This invitation link has expired</h1>
        <p className="text-sm text-muted">
          Invitation links work for {STAFF_INVITE_TTL_MINUTES / 60} hour and only once. Ask whoever invited you to send
          it again.
        </p>
        <Button asChild size="lg">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </div>
    );
  if (typeof link === "string")
    return (
      <div className="flex flex-col gap-4">
        <FormAlert>{link === "limited" ? rateLimit : "We couldn't check this invitation. Please try again."}</FormAlert>
        <Button onClick={() => setLink("checking")}>Try again</Button>
      </div>
    );
  return <ChoosePassword token={token} invite={link} expire={() => setLink("expired")} />;
}

function ChoosePassword({ token, invite, expire }: { token: string; invite: InviteStatus; expire: () => void }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { token, password: "", confirmPassword: "" },
  });
  useEffect(() => {
    if (accepted || isSubmitting) return;
    const timer = window.setTimeout(expire, Date.parse(invite.expiresAt) - Date.now());
    return () => window.clearTimeout(timer);
  }, [accepted, isSubmitting, expire, invite.expiresAt]);

  const submit = handleSubmit(async ({ password }) => {
    setMessage(null);
    try {
      const result = await acceptInvite({ token, password });
      setAccepted(true);
      if (result.mfaRequired) {
        setPendingMfa(result.ticket, result.enrollmentRequired);
        router.push("/mfa");
      } else {
        markSessionFresh();
        router.replace("/dashboard");
      }
    } catch (error) {
      if (invalidToken(error)) return expire();
      if (isApiError(error) && error.status === 422) {
        const issue = error.problem.errors?.find((e) => /^(body\.)?password$/.test(e.path));
        if (issue) return setError("password", { type: "server", message: issue.message }, { shouldFocus: true });
      }
      setMessage(
        isApiError(error) && error.status === 429 ? rateLimit : "We couldn't set your password. Please try again.",
      );
    }
  });
  return (
    <>
      <h1 className={heading}>Welcome, {invite.fullName}</h1>
      <p className="mt-1 mb-6 text-sm text-muted wrap-anywhere">
        Choose a password for {invite.email} ({invite.roleLabel}).
      </p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-sm text-muted">
          This link expires at{" "}
          <time dateTime={invite.expiresAt}>{new Date(invite.expiresAt).toLocaleTimeString()}</time>.
        </p>
        {message && <FormAlert>{message}</FormAlert>}
        <Field
          label="Password"
          error={errors.password?.message}
          hint={`At least ${PASSWORD_MIN_LENGTH} characters. Avoid passwords you use elsewhere.`}
        >
          {(control) => <PasswordInput {...control} autoComplete="new-password" {...register("password")} />}
        </Field>
        <Field label="Repeat password" error={errors.confirmPassword?.message}>
          {(control) => <PasswordInput {...control} autoComplete="new-password" {...register("confirmPassword")} />}
        </Field>
        <Button type="submit" size="lg" loading={isSubmitting || accepted}>
          Set password and continue
        </Button>
      </form>
    </>
  );
}
