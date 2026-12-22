import type { Metadata } from "next";
import { Brand } from "@/components/brand";
import { PublicDonationForm } from "@/features/donation-form/public-donation-form";

export const metadata: Metadata = {
  title: { absolute: "Donation form · HOPE Club" },
  description: "Send your donation details to HOPE Club for confirmation.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function GivePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-5 px-3 py-6 sm:px-6 sm:py-12">
      <header className="flex items-center justify-between gap-3 px-2">
        <Brand compact priority />
        <span className="font-display text-sm font-semibold text-heading">Donation form</span>
      </header>
      <div className="overflow-hidden rounded-card border border-border bg-surface shadow-sm">
        <div className="brand-gradient h-1.5" />
        <div className="p-5 sm:p-7">
          <PublicDonationForm token={token} key={token} />
        </div>
      </div>
    </main>
  );
}
