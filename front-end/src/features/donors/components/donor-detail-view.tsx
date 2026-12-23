"use client";

import { useState, type ReactNode } from "react";
import Link from "@/components/shell/portal-link";
import { usePortalNavigate } from "@/components/shell/portal-link";
import {
  ChevronRight,
  HandCoins,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  StickyNote,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { DetailPageSkeleton } from "@/components/page-skeletons";
import { TableSkeleton, TimelineSkeleton } from "@/components/ui/skeleton";
import { formatDate, initials } from "@/lib/format";
import { normalizeDonationFilters } from "@/features/donations/api";
import { DonationTable } from "@/features/donations/components/donation-table";
import { NewDonationSheet } from "@/features/lazy-forms";
import { useDonationList } from "@/features/donations/hooks/use-donations";
import { DeleteDonorDialog } from "@/features/donors/components/delete-donor-dialog";
import { DonorFormSheet } from "@/features/lazy-forms";
import { PortalAccessCard } from "./portal-access-card";
import { DonorTimelineList } from "@/features/donors/components/donor-timeline";
import { useDonor, useDonorTimeline } from "@/features/donors/hooks/use-donors";

function ContactRow({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Mail;
  label: string;
  children: ReactNode;
}) {
  return (
    // A <dl> may only hold <dt>/<dd> pairs, optionally grouped by ONE <div>: the icon sits inside the <dt>.
    <div className="relative min-w-0 ps-11">
      <dt className="text-xs font-medium text-muted">
        <span className="absolute start-0 top-0.5 inline-flex size-8 items-center justify-center rounded-input bg-muted text-muted">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        {label}
      </dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

/** Contacts belong to whoever added the donor: say so, rather than "not provided". */
function ContactMissing({ mine }: { mine: boolean }) {
  return (
    <span className="text-muted">
      {mine ? "Not provided" : "Your access does not include this donor’s contact details."}
    </span>
  );
}

export function DonorDetailView({ id }: { id: string }) {
  const navigate = usePortalNavigate();
  const canWrite = useCan("donors:write");
  const canRemove = useCan("records:remove");
  const canDonate = useCan("donations:write");

  const donorQuery = useDonor(id);
  const timelineQuery = useDonorTimeline(id);
  const donationsQuery = useDonationList(normalizeDonationFilters({ donorId: id }));

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [donationOpen, setDonationOpen] = useState(false);

  if (donorQuery.isPending) {
    return <DetailPageSkeleton second="timeline" actions={3} />;
  }
  if (donorQuery.isError) {
    return (
      <Card>
        <QueryError error={donorQuery.error} onRetry={() => void donorQuery.refetch()} />
      </Card>
    );
  }

  const donor = donorQuery.data;
  const donations = donationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const location = [donor.city, donor.country].filter(Boolean).join(", ");

  return (
    <>
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb" className="flex items-center gap-1">
            <Link
              href="/donors"
              className="rounded-sm underline-offset-4 hover:text-fg hover:underline"
            >
              Donors
            </Link>
            <ChevronRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            <CodeText aria-current="page" className="text-muted">
              {donor.donorCode}
            </CodeText>
          </nav>
        }
        title={donor.fullName}
        description={`Donor since ${formatDate(donor.createdAt)}`}
        actions={
          <>
            {canDonate ? (
              <Button onClick={() => setDonationOpen(true)}>
                <Plus aria-hidden="true" />
                New donation
              </Button>
            ) : null}
            {/* Only whoever added the donor (or a role that sees all records) may change it. */}
            {canWrite && donor.mine ? (
              <>
                <Button variant="secondary" onClick={() => setEditOpen(true)}>
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
                {canRemove && (
                  <Button variant="danger-ghost" onClick={() => setDeleteOpen(true)}>
                    <Trash2 aria-hidden="true" />
                    Remove
                  </Button>
                )}
              </>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <Card>
            <CardHeader className="items-center justify-start gap-4">
              <span
                aria-hidden="true"
                className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-sidebar text-base font-semibold text-sidebar-fg"
              >
                {initials(donor.fullName)}
              </span>
              <div className="min-w-0">
                <CardTitle className="truncate">{donor.fullName}</CardTitle>
                <CodeText className="text-muted">{donor.donorCode}</CodeText>
              </div>
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-4">
                <ContactRow icon={Mail} label="Email">
                  {donor.email ? (
                    <a
                      href={`mailto:${donor.email}`}
                      className="rounded-sm text-primary-text underline-offset-4 hover:underline"
                    >
                      {donor.email}
                    </a>
                  ) : (
                    <ContactMissing mine={donor.mine} />
                  )}
                </ContactRow>
                <ContactRow icon={Phone} label="Phone">
                  {donor.phone ? (
                    <span className="tabular">{donor.phone}</span>
                  ) : (
                    <ContactMissing mine={donor.mine} />
                  )}
                </ContactRow>
                <ContactRow icon={MapPin} label="Location">
                  {location || <span className="text-muted">Not provided</span>}
                </ContactRow>
                <ContactRow icon={StickyNote} label="Notes">
                  {donor.notes ? (
                    <span className="whitespace-pre-wrap">{donor.notes}</span>
                  ) : (
                    <span className="text-muted">None</span>
                  )}
                </ContactRow>
              </dl>
            </CardContent>
          </Card>
          <PortalAccessCard key={id} id={id} />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Donations</CardTitle>
                <CardDescription>Everything this donor has pledged or given.</CardDescription>
              </div>
            </CardHeader>
            {donationsQuery.isPending ? (
              <TableSkeleton rows={3} columns={5} label="donations" />
            ) : donationsQuery.isError ? (
              <QueryError
                error={donationsQuery.error}
                onRetry={() => void donationsQuery.refetch()}
              />
            ) : donations.length === 0 ? (
              <EmptyState
                icon={HandCoins}
                title="No donations yet"
                description="Donations from this donor will be listed here."
              />
            ) : (
              <>
                <DonationTable
                  donations={donations}
                  caption={`Donations from ${donor.fullName}`}
                  showDonor={false}
                />
                {donationsQuery.hasNextPage ? (
                  <div className="border-t border-border px-4 py-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={donationsQuery.isFetchingNextPage}
                      onClick={() => void donationsQuery.fetchNextPage()}
                    >
                      Load more
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Timeline</CardTitle>
                <CardDescription>
                  Donations, payments, receipts and project allocations — newest first.
                </CardDescription>
              </div>
            </CardHeader>
            {timelineQuery.isPending ? (
              <TimelineSkeleton rows={4} />
            ) : timelineQuery.isError ? (
              <QueryError
                error={timelineQuery.error}
                onRetry={() => void timelineQuery.refetch()}
              />
            ) : (
              <DonorTimelineList events={timelineQuery.data.events} />
            )}
          </Card>
        </div>
      </div>

      {canWrite && donor.mine ? (
        <>
          <DonorFormSheet open={editOpen} onOpenChange={setEditOpen} donor={donor} />
          {canRemove && (
            <DeleteDonorDialog
              donor={deleteOpen ? donor : null}
              onOpenChange={setDeleteOpen}
              onDeleted={() => navigate("/donors")}
            />
          )}
        </>
      ) : null}
      {canDonate ? (
        <NewDonationSheet open={donationOpen} onOpenChange={setDonationOpen} donor={donor} />
      ) : null}
    </>
  );
}
