import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DonorVerifyForm } from "@/features/donor-auth/components/donor-account-forms";
import { DONOR_LOGIN_URL } from "@/lib/donor-routes";

export const metadata: Metadata = { title: "Confirm your email address" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function DonorVerifyPage({ searchParams }: { searchParams: SearchParams }) {
  const { token } = await searchParams;
  if (typeof token !== "string" || token.length === 0) redirect(DONOR_LOGIN_URL);

  return (
    <>
      <h1 className="font-display text-xl font-semibold tracking-tight">Confirm your email address</h1>
      <p className="mt-1 mb-6 text-sm text-muted">
        Enter your password to finish. This makes sure the account is opened by the person who created it.
      </p>
      <DonorVerifyForm token={token} />
    </>
  );
}
