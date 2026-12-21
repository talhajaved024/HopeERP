"use client";

import { useState, type DragEvent } from "react";
import Link from "@/components/shell/portal-link";
import { ArrowRightLeft, MapPin } from "lucide-react";
import { checkProjectStatus, type Project, type ProjectStatus } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/components/ui/status-badge";
import { useLookups } from "@/components/shell/lookups-context";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { cn } from "@/lib/utils";
import { CompletionReasonDialog } from "@/features/projects/components/completion-reason-dialog";
import { FundingBar } from "@/features/projects/components/funding-bar";
import { useMoveProject } from "@/features/projects/hooks/use-projects";

const DRAG_TYPE = "application/x-hope-project";

interface ProjectBoardProps {
  projects: Project[];
  canWrite: boolean;
}

/**
 * Kanban by status. Cards are dragged between columns with the mouse (native drag and drop);
 * the "Move" menu on every card does the same from the keyboard or a touch screen.
 */
export function ProjectBoard({ projects, canWrite }: ProjectBoardProps) {
  const move = useMoveProject();
  const lookups = useLookups();
  const statusLabel = (code: string) => lookups.statusLabel(code, "project_status");
  // Columns in the order the database gives (app.status_labels).
  const columns = lookups.statuses("project_status").map((s) => s.code as ProjectStatus);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overStatus, setOverStatus] = useState<ProjectStatus | null>(null);

  /** A project waiting for its "why below the estimate" reason before it is completed. */
  const [completing, setCompleting] = useState<{ project: Project; shortfall: string } | null>(
    null,
  );

  const send = (project: Project, status: ProjectStatus, completionReason?: string) =>
    move.mutate(
      { id: project.id, status, completionReason },
      {
        onSuccess: () => {
          toast.success(`${project.projectCode} moved to ${statusLabel(status)}`);
          setCompleting(null);
        },
        onError: (error) => toastProblem(error, "Couldn't move the project"),
      },
    );

  /**
   * The same funding checks the API enforces, applied first so a refusal is explained without the
   * card jumping to the column and back. The API still has the last word.
   */
  const moveTo = (project: Project, status: ProjectStatus) => {
    if (project.status === status) return;
    const check = checkProjectStatus(status, project);
    if (!check.ok) {
      toast.error(`${project.projectCode} cannot move to ${statusLabel(status)}`, {
        description: check.message,
      });
      return;
    }
    if (check.shortfall !== null) {
      setCompleting({ project, shortfall: check.shortfall });
      return;
    }
    send(project, status);
  };

  const onDrop = (event: DragEvent, status: ProjectStatus) => {
    event.preventDefault();
    const id = event.dataTransfer.getData(DRAG_TYPE);
    const project = projects.find((p) => p.id === id);
    setDraggingId(null);
    setOverStatus(null);
    if (project) moveTo(project, status);
  };

  return (
    <>
      <div
        className="flex gap-3 overflow-x-auto p-3 sm:p-4"
        role="list"
        aria-label="Projects by status"
      >
        {columns.map((status) => {
          const column = projects.filter((project) => project.status === status);
          const isTarget = canWrite && draggingId !== null && overStatus === status;
          return (
            <section
              key={status}
              role="listitem"
              aria-label={`${statusLabel(status)}, ${column.length} ${column.length === 1 ? "project" : "projects"}`}
              onDragOver={
                canWrite
                  ? (event) => {
                      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setOverStatus(status);
                    }
                  : undefined
              }
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setOverStatus(null);
              }}
              onDrop={canWrite ? (event) => onDrop(event, status) : undefined}
              className={cn(
                "flex w-72 shrink-0 flex-col rounded-card border border-border bg-muted/50 transition-colors",
                isTarget && "border-primary bg-primary/10",
              )}
            >
              <header className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
                <StatusBadge status={status} />
                <span className="tabular text-xs font-medium text-muted">{column.length}</span>
              </header>
              <ul className="flex min-h-24 flex-1 flex-col gap-2 px-2 pb-2">
                {column.length === 0 ? (
                  <li className="px-1 py-6 text-center text-xs text-muted">
                    {canWrite ? "Drop a project here" : "No projects"}
                  </li>
                ) : null}
                {column.map((project) => (
                  <li
                    key={project.id}
                    draggable={canWrite}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(DRAG_TYPE, project.id);
                      event.dataTransfer.effectAllowed = "move";
                      setDraggingId(project.id);
                    }}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setOverStatus(null);
                    }}
                    className={cn(
                      "rounded-input border border-border bg-surface p-3 shadow-soft",
                      canWrite && "cursor-grab active:cursor-grabbing",
                      draggingId === project.id && "opacity-50",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <CodeText className="text-xs text-muted">{project.projectCode}</CodeText>
                        <Link
                          href={`/projects/${project.id}`}
                          draggable={false}
                          className="block rounded-sm text-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
                        >
                          {project.title}
                        </Link>
                      </div>
                      {canWrite ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move ${project.title} to another status`}
                            >
                              <ArrowRightLeft aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            {columns
                              .filter((target) => target !== project.status)
                              .map((target) => (
                                <DropdownMenuItem
                                  key={target}
                                  onSelect={() => moveTo(project, target)}
                                >
                                  Move to {statusLabel(target)}
                                </DropdownMenuItem>
                              ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                    <p className="mt-1 flex items-center gap-1 truncate text-xs text-muted">
                      {project.projectType && <span>{project.projectType}</span>}
                      {project.deploymentArea ? (
                        <>
                          <MapPin className="ms-1 size-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{project.deploymentArea}</span>
                        </>
                      ) : null}
                    </p>
                    <FundingBar
                      compact
                      className="mt-2.5"
                      allocated={project.allocated}
                      estimatedCost={project.estimatedCost}
                      currency={project.currency}
                    />
                    <p className="tabular mt-1.5 text-xs text-muted">
                      Progress {project.progressPct}%
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <CompletionReasonDialog
        project={completing?.project ?? null}
        shortfall={completing?.shortfall ?? null}
        loading={move.isPending}
        onCancel={() => setCompleting(null)}
        onConfirm={(reason) => completing && send(completing.project, "completed", reason)}
      />
    </>
  );
}
