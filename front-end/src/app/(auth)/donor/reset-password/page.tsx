import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DonorResetForm } from "@/features/donor-auth/components/donor-account-forms";
import { DONOR_FORGOT_URL } from "@/lib/donor-routes";

export const metadata: Metadata = { title: "Choose a new password" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function DonorResetPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const { token } = await searchParams;
  if (typeof token !== "string" || token.length === 0) redirect(DONOR_FORGOT_URL);

  return (
    <>
      <h1 className="font-display text-xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Setting a new password signs you out everywhere.</p>
      <DonorResetForm token={token} />
    </>
  );
}
