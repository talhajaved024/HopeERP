import type { Metadata } from "next";
import { DonorForgotForm } from "@/features/donor-auth/components/donor-account-forms";

export const metadata: Metadata = { title: "Reset your password" };

export default function DonorForgotPasswordPage() {
  return (
    <>
      <h1 className="font-display text-xl font-semibold tracking-tight">Reset your password</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Enter the email address of your donor account and we&apos;ll send you a reset link. If you sign in with a Donor ID only, ask HOPE Club for a new setup code.</p>
      <DonorForgotForm />
    </>
  );
}
