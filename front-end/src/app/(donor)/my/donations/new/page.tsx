import { redirect } from "next/navigation";
import { Card } from "@/components/ui/card";
import { DonorDonationForm } from "@/features/donor-portal/components/donor-donation-form";
import { DonorReadError } from "@/features/donor-portal/components/donor-refresh";
import { donorFormData } from "@/lib/donor-auth";
import { DONOR_HOME_URL } from "@/lib/donor-routes";

export const metadata = { title: "Record a donation" };

export default async function NewDonationPage() {
  const result = await donorFormData("/donation-form");
  if (result.donor.state !== "active") redirect(DONOR_HOME_URL);
  return (
    <Card className="mx-auto max-w-xl p-5 sm:p-7">
      {result.data ? (
        <DonorDonationForm lists={result.data} key={result.donor.accountId} />
      ) : (
        <DonorReadError key={result.requestId} what="the donation form" retryAfter={result.retryAfter} />
      )}
    </Card>
  );
}
