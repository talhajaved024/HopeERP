import type { Metadata } from "next";
import Decimal from "decimal.js";
import { HeartHandshake } from "lucide-react";
import type { DonorDonation } from "@hope/shared";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AnnouncementBanner } from "@/features/donor-portal/components/donor-announcements";
import { DonationCard } from "@/features/donor-portal/components/donor-parts";
import { DonorGate } from "@/features/donor-portal/components/donor-gate";
import { donorData, getDonorAnnouncements } from "@/lib/donor-auth";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "My donations" };

/** Totals per currency (amounts in different currencies are never added together). */
function totals(donations: DonorDonation[]) {
  const byCurrency = new Map<string, { given: Decimal; received: Decimal }>();
  for (const d of donations) {
    const sum = byCurrency.get(d.currency) ?? { given: new Decimal(0), received: new Decimal(0) };
    byCurrency.set(d.currency, { given: sum.given.plus(d.amount), received: sum.received.plus(d.amountPaid) });
  }
  return [...byCurrency].map(([currency, sum]) => ({
    currency,
    given: formatMoney(sum.given.toFixed(2), currency),
    received: formatMoney(sum.received.toFixed(2), currency),
  }));
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="font-display tabular mt-1 text-[22px] font-bold text-heading">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </Card>
  );
}

export default async function DonorHomePage() {
  const { donor, data } = await donorData<{ data: DonorDonation[] }>("/donations");
  const announcements = await getDonorAnnouncements();
  if (!data) return <DonorGate donor={donor} key={donor.state} announcements={announcements} />;
  const donations = data.data;
  const firstName = donor.fullName.trim().split(/\s+/)[0] ?? donor.fullName;
  const projects = new Set(donations.flatMap((d) => d.projects.map((p) => p.id)));
  const completed = new Set(donations.flatMap((d) => d.projects.filter((p) => p.status === "completed").map((p) => p.id)));

  return (
    <>
      <header className="mb-6">
        <h1 className="font-display text-xl leading-8 font-semibold tracking-tight text-balance">Thank you, {firstName}</h1>
        <p className="mt-1 text-sm text-muted">Here is everything you have given to HOPE Club, and what it is making possible.</p>
        <p className="mt-1 text-sm sm:hidden">Donor ID <code>{donor.donorCode}</code></p>
      </header>

      {/* What the club has announced and this donor has not read yet. */}
      <AnnouncementBanner list={announcements} />

      {donations.length === 0 ? (
        <Card>
          <EmptyState
            icon={HeartHandshake}
            title="No donations on your account yet"
            description={
              <>
                Donations recorded under your Donor ID <strong>{donor.donorCode}</strong> will appear here. Contact HOPE Club if a donation is missing.
              </>
            }
          />
        </Card>
      ) : (
        <>
          <section aria-label="Your giving in figures" className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {totals(donations).map((t) => (
              <Figure key={t.currency} label={`Total given (${t.currency})`} value={t.given} hint={`${t.received} received so far`} />
            ))}
            <Figure label="Donations" value={String(donations.length)} />
            <Figure
              label="Projects supported"
              value={String(projects.size)}
              hint={projects.size > 0 ? `${completed.size} completed` : "Assigned by the team as work is planned"}
            />
          </section>

          <section aria-labelledby="donations-heading">
            <h2 id="donations-heading" className="mb-3 text-base font-semibold tracking-tight">
              Your donations
            </h2>
            <ul className="flex flex-col gap-4">
              {donations.map((donation) => (
                <li key={donation.id}>
                  <DonationCard donation={donation} />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
