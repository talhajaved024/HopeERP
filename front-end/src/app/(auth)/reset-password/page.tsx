import type { Metadata } from "next";
import { ForgotPasswordForm, NewPasswordForm } from "@/features/auth/components/reset-password-forms";

export const metadata: Metadata = { title: "Reset password" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ResetPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const token = typeof params.token === "string" && params.token.length > 0 ? params.token : null;

  return token ? (
    <>
      <h1 className="font-display text-xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Setting a new password signs you out everywhere.</p>
      <NewPasswordForm token={token} />
    </>
  ) : (
    <>
      <h1 className="font-display text-xl font-semibold tracking-tight">Reset your password</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Enter your work email and we&apos;ll send you a reset link.</p>
      <ForgotPasswordForm />
    </>
  );
}
