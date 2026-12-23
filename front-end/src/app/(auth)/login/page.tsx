import type { Metadata } from "next";
import { LoginSwitcher } from "@/features/donor-auth/components/login-switcher";
import { redirect } from "next/navigation";
import { getDonor } from "@/lib/donor-auth";
import { googleSignInEnabled } from "@/lib/donor-config";
import { DONOR_HOME_URL } from "@/lib/donor-routes";
import { sanitizeNext } from "@/lib/safe-next";

export const metadata: Metadata = { title: "Sign in" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Staff and donor sign-in share this page; `?as=donor` shows the donor side (see LoginSwitcher). */
export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = sanitizeNext(typeof params.next === "string" ? params.next : null);

  // A donor who is still signed in does not need the form: take them to their donations. The
  // session is checked with the API (not just "a cookie exists"), so a dead one shows the form.
  if (params.as === "donor" && (await getDonor().catch(() => null))) redirect(DONOR_HOME_URL);

  return (
    <>
      <LoginSwitcher next={next} twoStep={params.reason === "two-step"} googleEnabled={await googleSignInEnabled()} />
      <a className="mt-2 block py-3 text-center text-sm text-primary-text hover:underline" href="/vendor/login">Vendor? Sign in here</a>
    </>
  );
}
