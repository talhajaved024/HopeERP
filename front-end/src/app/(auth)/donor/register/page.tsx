import type { Metadata } from "next";
import { DonorRegisterForm } from "@/features/donor-auth/components/donor-account-forms";
import { googleSignInEnabled } from "@/lib/donor-config";

export const metadata: Metadata = { title: "Create a donor account" };

export default async function DonorRegisterPage() {
  return (
    <>
      <h1 className="font-display text-xl font-semibold tracking-tight">Create a donor account</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Follow your donations and see what they made possible.</p>
      <DonorRegisterForm googleEnabled={await googleSignInEnabled()} />
    </>
  );
}
