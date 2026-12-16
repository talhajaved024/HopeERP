import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Download, FolderKanban, Images, ReceiptText } from "lucide-react";
import type { DonorDonationDetail } from "@hope/shared";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { ToneBadge } from "@/components/ui/status-badge";
import { Meter, ProjectProgress, percentOf } from "@/features/donor-portal/components/donor-parts";
import { MediaGallery } from "@/features/donor-portal/components/media-gallery";
import { DonorGate } from "@/features/donor-portal/components/donor-gate";
import { DonationJourney } from "@/features/donor-portal/components/donation-journey";
import { donorData, getDonorAnnouncements } from "@/lib/donor-auth";
import { receiptDownloadUrl } from "@/lib/donor-client";
import { DONOR_HOME_URL } from "@/lib/donor-routes";
import { formatDate, formatMoney } from "@/lib/format";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Donation" };

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="tabular mt-0.5 text-base font-semibold">{value}</dd>
    </div>
  );
}

export default async function DonorDonationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await donorData<DonorDonationDetail>(`/donations/${encodeURIComponent(id)}`).catch((error: unknown) => {
    // Someone else's donation and a mistyped address look the same: not found.
    if (isApiError(error) && (error.status === 404 || error.status === 422)) notFound();
    throw error;
  });
  if (!result.data) return <DonorGate donor={result.donor} key={result.donor.state} announcements={await getDonorAnnouncements()} />;
  const donation = result.data;

  const money = (amount: string) => formatMoney(amount, donation.currency);
  const paid = percentOf(donation.amountPaid, donation.amount);

  return (
    <>
      <header className="mb-6">
        <nav aria-label="Breadcrumb" className="mb-1.5 flex items-center gap-1 text-sm text-muted">
          <Link href={DONOR_HOME_URL} className="rounded-sm underline-offset-4 hover:text-fg hover:underline">
            My donations
          </Link>
          <ChevronRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
          <span aria-current="page">{formatDate(donation.donationDate)}</span>
        </nav>
        <h1 className="font-display flex flex-wrap items-center gap-3 text-xl leading-8 font-semibold tracking-tight">
          <span className="tabular">{money(donation.amount)}</span>
          <ToneBadge label={donation.statusLabel.label} tone={donation.statusLabel.tone} />
        </h1>
        <p className="mt-1 text-sm text-muted">
          Given on {formatDate(donation.donationDate)}
          {donation.purpose ? ` · ${donation.purpose}` : ""}
          {donation.campaignName ? ` · ${donation.campaignName}` : ""}
        </p>
      </header>
      <DonationJourney donation={donation} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-4">
          <Card className="self-start lg:w-full">
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
                <Stat label="Pledged" value={money(donation.amount)} />
                <Stat label="Received" value={money(donation.amountPaid)} />
                <Stat label="Still to come" value={money(donation.amountRemaining)} />
                <Stat label="Projects" value={String(donation.projects.length)} />
              </dl>
              <div>
                <Meter
                  label="Share of this donation received"
                  percent={paid}
                  valueText={`${money(donation.amountPaid)} of ${money(donation.amount)} received`}
                  tone="success"
                />
                <p className="tabular mt-1.5 text-xs text-muted">{Math.round(paid)}% received</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Receipts</CardTitle>
                <CardDescription>Official receipts issued for this donation.</CardDescription>
              </div>
            </CardHeader>
            {donation.receipts.length === 0 ? (
              <EmptyState icon={ReceiptText} title="No receipt yet" description="A receipt appears here once HOPE Club has issued one." className="py-8" />
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {donation.receipts.map((receipt) => (
                  <li key={receipt.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <CodeText className="text-sm font-medium">{receipt.receiptNo}</CodeText>
                      <p className="tabular text-xs text-muted">
                        {formatDate(receipt.issuedOn)} · {formatMoney(receipt.amount, receipt.currency)}
                      </p>
                    </div>
                    {receipt.pdfReady ? (
                      <a href={receiptDownloadUrl(receipt.id)} className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}>
                        <Download aria-hidden="true" />
                        Download
                        <span className="sr-only"> receipt {receipt.receiptNo} (PDF)</span>
                      </a>
                    ) : (
                      <span className="text-xs text-muted">Being prepared…</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Where your donation went</CardTitle>
                <CardDescription>The projects this donation funds, and how far along each one is.</CardDescription>
              </div>
            </CardHeader>
            {donation.projects.length === 0 ? (
              <EmptyState
                icon={FolderKanban}
                title="Not yet assigned to a project"
                description="The team assigns donations to projects as work is planned. You will see it here when it is."
                className="py-8"
              />
            ) : (
              <CardContent>
                <ul className="flex flex-col gap-3">
                  {donation.projects.map((project) => (
                    <li key={project.id}>
                      <ProjectProgress project={project} />
                    </li>
                  ))}
                </ul>
              </CardContent>
            )}
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Photos and videos</CardTitle>
                <CardDescription>Shared by the HOPE Club team, and from the projects above.</CardDescription>
              </div>
            </CardHeader>
            {donation.media.length === 0 ? (
              <EmptyState
                icon={Images}
                title="Nothing to show yet"
                description="Photos and videos appear here as the work your donation funds gets under way."
                className="py-8"
              />
            ) : (
              <CardContent>
                <MediaGallery items={donation.media} />
              </CardContent>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
