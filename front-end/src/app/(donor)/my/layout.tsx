import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DonorShell } from "@/features/donor-portal/components/donor-shell";
import { getDonorAnnouncements, requireDonor } from "@/lib/donor-auth";

export const metadata: Metadata = { title: { default: "My donations", template: "%s · HOPE Club" } };

/** The donor's own area. Anyone without a donor session is sent to the donor sign-in page. */
export default async function DonorLayout({ children }: { children: ReactNode }) {
  const donor = await requireDonor();
  return (
    <DonorShell donor={donor} announcements={await getDonorAnnouncements()}>
      {children}
    </DonorShell>
  );
}
