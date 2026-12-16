"use client";

import { useState, type DragEvent } from "react";
import Link from "@/components/shell/portal-link";
import { ArrowRight, FolderKanban, HandCoins } from "lucide-react";
import { isProjectClosed, type Donation, type Project } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/shell/session-context";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Money } from "@/components/ui/money";
import { CardListSkeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SplitDialog, type SplitTarget } from "@/features/allocations/components/split-dialog";
import { useUnallocatedDonations } from "@/features/allocations/hooks/use-allocations";
import { normalizeProjectFilters } from "@/features/projects/api";
import { FundingBar } from "@/features/projects/components/funding-bar";
import { useProjectList } from "@/features/projects/hooks/use-projects";
import { OwnRecordsHint } from "@/components/own-records-hint";

const DRAG_TYPE = "application/x-hope-donation";
const ALL_PROJECTS = normalizeProjectFilters({});

/**
 * Donations with money still to allocate (left) are dragged onto open projects (right); the
 * split dialog then asks how much. "Allocate" on each donation does the same without dragging.
 */
export function AllocationsView() {
  const donationsQuery = useUnallocatedDonations();
  const projectsQuery = useProjectList(ALL_PROJECTS);
  const [target, setTarget] = useState<SplitTarget | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overProjectId, setOverProjectId] = useState<string | null>(null);
  const canAllocate = useCan("allocations:write");

  // A donation that was just fully allocated stays in the cache until the refetch; hide it.
  const donations = (donationsQuery.data?.pages.flatMap((page) => page.data) ?? []).filter(
    (donation) => donation.amountUnallocated !== "0.00",
  );
  const allProjects = projectsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const openProjects = allProjects.filter((project) => !isProjectClosed(project.status));
  const dragging = donations.find((donation) => donation.id === draggingId) ?? null;

  const endDrag = () => {
    setDraggingId(null);
    setOverProjectId(null);
  };

  const onDrop = (event: DragEvent, project: Project) => {
    event.preventDefault();
    const donation = donations.find((d) => d.id === event.dataTransfer.getData(DRAG_TYPE));
    endDrag();
    if (!donation) return;
    if (donation.currency !== project.currency) {
      toast.error("Different currencies", {
        description: `This donation is in ${donation.currency}; ${project.projectCode} is budgeted in ${project.currency}.`,
      });
      return;
    }
    setTarget({ donation, projectId: project.id });
  };

  return (
    <>
      <PageHeader
        title="Allocations"
        description={<>Assign donations to the projects they fund. A donation can be split across several projects.<OwnRecordsHint on="money" /></>}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="self-start">
          <CardHeader>
            <div>
              <CardTitle>Donations to allocate</CardTitle>
              <CardDescription>Drag one onto a project, or use Allocate.</CardDescription>
            </div>
          </CardHeader>
          {donationsQuery.isPending ? (
            <CardListSkeleton rows={4} label="donations to allocate" variant="action" />
          ) : donationsQuery.isError ? (
            <QueryError
              error={donationsQuery.error}
              onRetry={() => void donationsQuery.refetch()}
            />
          ) : donations.length === 0 ? (
            <EmptyState
              icon={HandCoins}
              title="Everything is allocated"
              description="New donations will appear here until they are assigned to a project."
            />
          ) : (
            <ul
              className="flex flex-col gap-2 p-3 sm:p-4"
              aria-label="Donations with an unallocated balance"
            >
              {donations.map((donation: Donation) => (
                <li
                  key={donation.id}
                  draggable={canAllocate}
                  onDragStart={(event) => {
                    if (!canAllocate) return;
                    event.dataTransfer.setData(DRAG_TYPE, donation.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDraggingId(donation.id);
                  }}
                  onDragEnd={endDrag}
                  className={cn(
                    "flex items-center gap-3 rounded-input border border-border bg-surface p-3",
                    canAllocate && "cursor-grab active:cursor-grabbing",
                    draggingId === donation.id && "opacity-50",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/donations/${donation.id}`}
                      draggable={false}
                      className="rounded-sm text-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
                    >
                      {donation.donorName}
                    </Link>
                    <p className="truncate text-xs text-muted">
                      <CodeText className="text-xs">{donation.donorCode}</CodeText> ·{" "}
                      {formatDate(donation.donationDate)}
                      {donation.purpose ? ` · ${donation.purpose}` : ""}
                    </p>
                    <p className="mt-1 text-sm">
                      <Money
                        amount={donation.amountUnallocated}
                        currency={donation.currency}
                        className="font-semibold"
                      />{" "}
                      <span className="text-muted">
                        to allocate of{" "}
                        <Money amount={donation.amount} currency={donation.currency} />
                      </span>
                    </p>
                  </div>
                  <StatusBadge status={donation.status} className="hidden sm:inline-flex" />
                  {canAllocate ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setTarget({ donation, projectId: null })}
                    >
                      Allocate
                      <ArrowRight className="rtl:-scale-x-100" aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              ))}
              {donationsQuery.hasNextPage ? (
                <li>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={donationsQuery.isFetchingNextPage}
                    onClick={() => void donationsQuery.fetchNextPage()}
                  >
                    Load more donations
                  </Button>
                </li>
              ) : null}
            </ul>
          )}
        </Card>

        <Card className="self-start">
          <CardHeader>
            <div>
              <CardTitle>Open projects</CardTitle>
              <CardDescription>
                Completed and cancelled projects cannot receive allocations.
              </CardDescription>
            </div>
          </CardHeader>
          {projectsQuery.isPending ? (
            <CardListSkeleton rows={4} label="open projects" variant="meter" />
          ) : projectsQuery.isError ? (
            <QueryError error={projectsQuery.error} onRetry={() => void projectsQuery.refetch()} />
          ) : openProjects.length === 0 ? (
            <EmptyState
              icon={FolderKanban}
              title="No open projects"
              description="Create a project before allocating donations."
            />
          ) : (
            <ul className="flex flex-col gap-2 p-3 sm:p-4" aria-label="Open projects">
              {openProjects.map((project) => {
                const accepts = dragging !== null && dragging.currency === project.currency;
                return (
                  <li
                    key={project.id}
                    onDragOver={(event) => {
                      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = accepts ? "move" : "none";
                      setOverProjectId(project.id);
                    }}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                        setOverProjectId(null);
                    }}
                    onDrop={(event) => onDrop(event, project)}
                    className={cn(
                      "rounded-input border border-border bg-surface p-3 transition-colors",
                      dragging !== null && !accepts && "opacity-50",
                      accepts && "border-dashed border-primary",
                      accepts && overProjectId === project.id && "bg-primary/10",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <CodeText className="text-xs text-muted">{project.projectCode}</CodeText>
                        <Link
                          href={`/projects/${project.id}`}
                          className="block rounded-sm text-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
                        >
                          {project.title}
                        </Link>
                      </div>
                      <StatusBadge status={project.status} />
                    </div>
                    <FundingBar
                      compact
                      className="mt-2.5"
                      allocated={project.allocated}
                      estimatedCost={project.estimatedCost}
                      currency={project.currency}
                    />
                  </li>
                );
              })}
              {projectsQuery.hasNextPage ? (
                <li>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={projectsQuery.isFetchingNextPage}
                    onClick={() => void projectsQuery.fetchNextPage()}
                  >
                    Load more projects
                  </Button>
                </li>
              ) : null}
            </ul>
          )}
        </Card>
      </div>

      <SplitDialog target={target} projects={allProjects} onClose={() => setTarget(null)} />
    </>
  );
}
