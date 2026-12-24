"use client";

import { Slider } from "@/components/ui/slider";
import { useState, type ReactNode } from "react";
import Decimal from "decimal.js";
import Link from "@/components/shell/portal-link";
import {
  CalendarDays,
  ChevronRight,
  ExternalLink,
  FileText,
  HandCoins,
  MapPin,
  Pencil,
  Store,
  Tag,
  UserRound,
} from "lucide-react";
import { isProjectClosed, type Allocation, type ProjectDetail } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { can } from "@/lib/rbac";
import { VendorLabel } from "@/features/vendors/components/vendor-labels";
import { useCan, useSession } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { FormAlert } from "@/components/ui/form";
import { Money } from "@/components/ui/money";
import { DetailPageSkeleton } from "@/components/page-skeletons";
import { TableSkeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toastProblem } from "@/lib/form-errors";
import { formatDate, formatMoney } from "@/lib/format";
import { BeneficiariesCard } from "@/features/projects/components/beneficiaries-card";
import { FundingBar } from "@/features/projects/components/funding-bar";
import { GalleryCard } from "@/features/projects/components/gallery-card";
import { WhatsappCard } from "@/features/project-messages/whatsapp-card";
import { ChangeAllocationDialog, ProjectFormSheet } from "@/features/lazy-forms";
import {
  useProject,
  useProjectAllocations,
  useUpdateProject,
} from "@/features/projects/hooks/use-projects";

function DetailRow({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Tag;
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

const none = <span className="text-muted">Not provided</span>;

/** Progress slider: the bar follows the thumb, one PATCH is sent when the thumb is released. */
function ProgressControl({ project, canWrite }: { project: ProjectDetail; canWrite: boolean }) {
  const update = useUpdateProject(project.id);
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? project.progressPct;

  const commit = (next: number) => {
    if (next === project.progressPct) {
      setDraft(null);
      return;
    }
    update.mutate(
      { progressPct: next },
      {
        onError: (error) => toastProblem(error, "Couldn't update the progress"),
        // Keep showing the new value until the refreshed project arrives.
        onSettled: () => setDraft(null),
      },
    );
  };

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label id="project-progress-label" className="text-sm font-medium">
          Progress
        </label>
        <span className="tabular text-sm font-semibold">{value}%</span>
      </div>
      {canWrite ? (
        <Slider
          aria-labelledby="project-progress-label"
          value={value}
          step={5}
          disabled={update.isPending}
          onChange={setDraft}
          onCommit={commit}
          className="mt-2"
        />
      ) : (
        <div
          id="project-progress"
          role="meter"
          aria-label="Progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-border"
        >
          <span className="block h-full bg-primary" style={{ width: `${value}%` }} />
        </div>
      )}
    </div>
  );
}

function AllocationsCard({ project }: { project: ProjectDetail }) {
  const query = useProjectAllocations(project.id);
  const [editing, setEditing] = useState<Allocation | null>(null);
  const canReduce = useCan("allocations:reduce");
  const canChange = useCan("allocations:write") && (canReduce || !isProjectClosed(project.status));
  const allocations = query.data?.data ?? [];

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Funding sources</CardTitle>
          <CardDescription>
            {project.donorCount === 0
              ? "Donations allocated to this project."
              : `Donations from ${project.donorCount} ${project.donorCount === 1 ? "donor" : "donors"}.`}
          </CardDescription>
        </div>
      </CardHeader>
      {query.isPending ? (
        <TableSkeleton rows={3} columns={canChange ? 4 : 3} label="funding sources" />
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : allocations.length === 0 ? (
        <EmptyState
          icon={HandCoins}
          title="Nothing allocated yet"
          description="Donations allocated to this project will be listed here."
        />
      ) : (
        <TableContainer>
          <Table>
            <TableCaption>Donations allocated to {project.title}</TableCaption>
            <TableHeader>
              <tr>
                <TableHead>Donor</TableHead>
                <TableHead className="hidden sm:table-cell">Allocated on</TableHead>
                <TableHead className="text-end">Amount</TableHead>
                {canChange && <TableHead><span className="sr-only">Actions</span></TableHead>}
              </tr>
            </TableHeader>
            <TableBody>
              {allocations.map((allocation) => (
                <TableRow key={allocation.id}>
                  <TableCell>
                    <Link
                      href={`/donations/${allocation.donationId}`}
                      className="rounded-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
                    >
                      {allocation.donorName}
                    </Link>
                    <CodeText className="ms-2 text-xs text-muted">{allocation.donorCode}</CodeText>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted sm:table-cell">
                    {formatDate(allocation.allocatedAt)}
                  </TableCell>
                  <TableCell className="text-end">
                    <Money amount={allocation.amount} currency={allocation.currency} />
                  </TableCell>
                  {canChange && (
                    <TableCell className="text-end">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(allocation)}>
                        Change amount
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {canChange && <ChangeAllocationDialog allocation={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

/**
 * What the funding bar does not say: how much of the allocated money has actually been received
 * (allocations are made from pledges), and why a project was completed below its estimate.
 */
function FundingChecks({ project }: { project: ProjectDetail }) {
  const money = (amount: string) => formatMoney(amount, project.currency);
  const unreceived = new Decimal(project.allocated).minus(project.allocatedReceived);
  const hasAllocations = new Decimal(project.allocated).gt(0);
  if (!hasAllocations && !project.completionNote) return null;
  return (
    <div className="flex flex-col gap-3">
      {hasAllocations ? (
        <p className="text-sm">
          <span className="tabular font-medium">{money(project.allocatedReceived)}</span>{" "}
          <span className="text-muted">of the allocated {money(project.allocated)} has been received from donors.</span>
        </p>
      ) : null}
      {unreceived.gt(0) && project.status === "completed" ? (
        <FormAlert tone="warning" title={`Completed, but ${money(unreceived.toFixed(2))} of its funding has not been received yet`}>
          Some of the donations allocated to this project are still unpaid pledges. Follow them up under Payments.
        </FormAlert>
      ) : null}
      {project.completionNote ? (
        <FormAlert tone="info" title="Completed below its estimated cost">
          <span className="whitespace-pre-wrap">{project.completionNote}</span>
        </FormAlert>
      ) : null}
    </div>
  );
}

export function ProjectDetailView({ id }: { id: string }) {
  const canWrite = useCan("projects:write");
  const canOpenVendor = can(useSession().permissions, "vendors:manage");
  const canReport = useCan("reports:generate");
  const projectQuery = useProject(id);
  const [editOpen, setEditOpen] = useState(false);

  if (projectQuery.isPending) {
    return <DetailPageSkeleton second="table" actions={2} />;
  }
  if (projectQuery.isError) {
    return (
      <Card>
        <QueryError error={projectQuery.error} onRetry={() => void projectQuery.refetch()} />
      </Card>
    );
  }

  const project = projectQuery.data;
  const hasCoordinates = project.latitude !== null && project.longitude !== null;

  return (
    <>
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb" className="flex items-center gap-1">
            <Link
              href="/projects"
              className="rounded-sm underline-offset-4 hover:text-fg hover:underline"
            >
              Projects
            </Link>
            <ChevronRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            <CodeText aria-current="page" className="text-muted">
              {project.projectCode}
            </CodeText>
          </nav>
        }
        title={project.title}
        description={[project.projectType, project.deploymentArea].filter(Boolean).join(" · ")}
        actions={
          <>
            {canReport && project.status === "completed" ? (
              <Button asChild>
                <Link href={`/reports?project=${project.id}`}>
                  <FileText aria-hidden="true" />
                  Completion report
                </Link>
              </Button>
            ) : null}
            {canWrite ? (
              <Button variant="secondary" onClick={() => setEditOpen(true)}>
                <Pencil aria-hidden="true" />
                Edit
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card className="self-start">
          <CardHeader className="items-center justify-between gap-4">
            <div className="min-w-0">
              <CardTitle className="truncate">Details</CardTitle>
              <CodeText className="text-muted">{project.projectCode}</CodeText>
            </div>
            <StatusBadge status={project.status} />
          </CardHeader>
          <CardContent>
            <dl className="flex flex-col gap-4">
              {project.projectType && <DetailRow icon={Tag} label="Type">{project.projectType}</DetailRow>}
              <DetailRow icon={Store} label="Vendor">
                {!project.vendor ? "None" : canOpenVendor ? (
                  <Link href={"/vendors/" + project.vendor.id} prefetch={false} className="inline-flex max-w-full rounded-sm text-primary-text hover:underline">
                    <VendorLabel vendor={project.vendor} />
                  </Link>
                ) : <VendorLabel vendor={project.vendor} />}
              </DetailRow>
              <DetailRow icon={UserRound} label="Representative">
                {project.representative ?? none}
              </DetailRow>
              <DetailRow icon={MapPin} label="Location">
                {project.address || project.deploymentArea ? (
                  <span className="whitespace-pre-wrap">
                    {[project.address, project.deploymentArea].filter(Boolean).join("\n")}
                  </span>
                ) : (
                  none
                )}
                {hasCoordinates ? (
                  <p className="tabular mt-1 text-xs text-muted">
                    {project.latitude}, {project.longitude}
                  </p>
                ) : null}
                {project.mapsUrl ? (
                  <a
                    href={project.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 rounded-sm text-primary-text underline-offset-4 hover:underline"
                  >
                    Open in Google Maps
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                ) : null}
              </DetailRow>
              <DetailRow icon={CalendarDays} label="Dates">
                <span>Started {project.startDate ? formatDate(project.startDate) : "—"}</span>
                <br />
                <span>
                  Completed {project.completionDate ? formatDate(project.completionDate) : "—"}
                </span>
              </DetailRow>
            </dl>
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Funding and progress</CardTitle>
                <CardDescription>
                  {project.familiesServed} {project.familiesServed === 1 ? "family" : "families"}{" "}
                  served so far.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <FundingBar
                allocated={project.allocated}
                estimatedCost={project.estimatedCost}
                currency={project.currency}
              />
              <FundingChecks project={project} />
              <ProgressControl project={project} canWrite={canWrite} />
            </CardContent>
          </Card>

          <GalleryCard projectId={project.id} canWrite={canWrite} />
          <WhatsappCard key={project.id} projectId={project.id} />
          <BeneficiariesCard projectId={project.id} canWrite={canWrite} />
          <AllocationsCard project={project} />
        </div>
      </div>

      {canWrite ? (
        <ProjectFormSheet open={editOpen} onOpenChange={setEditOpen} project={project} />
      ) : null}
    </>
  );
}
