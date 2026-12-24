"use client";

import { Slider } from "@/components/ui/slider";
import { SearchableSelect } from "@/components/ui/combobox";
import { useId, useState } from "react";
import { isProjectClosed, type Donation, type Project } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { formatMoney } from "@/lib/format";
import { isApiError } from "@/lib/problem";
import { computeSplit, shareOf } from "@/features/allocations/api";
import { useMatchingProjects } from "@/features/projects/hooks/use-matching-projects";
import { useAllocate } from "@/features/allocations/hooks/use-allocations";

export interface SplitTarget {
  donation: Donation;
  /** Preselected when a donation was dropped on a project; null when opened from the button. */
  projectId: string | null;
}

interface SplitDialogProps {
  target: SplitTarget | null;
  projects: Project[];
  onClose: () => void;
}

export function SplitDialog({ target, projects, onClose }: SplitDialogProps) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {/* Mounted per opening, so every allocation starts from the full unallocated balance. */}
        {target ? <SplitForm target={target} projects={projects} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function SplitForm({ target, projects, onClose }: { target: SplitTarget; projects: Project[]; onClose: () => void }) {
  const { donation } = target;
  const sliderId = useId();
  const allocate = useAllocate();
  // Only open projects in the donation's currency can take the money.
  const { projectNameLabel, projectTypeLabel } = donation;
  const { query, matches } = useMatchingProjects(projectNameLabel, projectTypeLabel, donation.currency);
  const ids = new Set(matches.map((p) => p.id));
  const others = projects.filter((p) => !ids.has(p.id) && !isProjectClosed(p.status) && p.currency === donation.currency);
  // A staff member may already have paged further down the board than the matching query.
  const preferred = (p: Project) => p.title.toLowerCase() === projectNameLabel?.toLowerCase() &&
    p.projectType?.toLowerCase() === projectTypeLabel?.toLowerCase();
  const eligible = projectNameLabel
    ? [...matches, ...others.filter(preferred), ...others.filter((p) => !preferred(p))]
    : others;

  const [projectId, setProjectId] = useState(target.projectId ?? "");
  const [amount, setAmount] = useState(donation.amountUnallocated);
  const [serverError, setServerError] = useState<string | null>(null);
  const split = computeSplit(donation.amountUnallocated, amount);
  const project = eligible.find((p) => p.id === projectId);

  const submit = () => {
    if (!project || !split.valid) return;
    setServerError(null);
    allocate.mutate(
      { donationId: donation.id, projectId: project.id, amount: amount.trim() },
      {
        onSuccess: () => {
          toast.success("Donation allocated", {
            description: `${formatMoney(amount.trim(), donation.currency)} → ${project.title}`,
          });
          onClose();
        },
        onError: (error) => {
          // The optimistic change has already been rolled back; say why.
          if (isApiError(error) && (error.status === 422 || error.status === 409)) {
            setServerError(error.problem.errors?.[0]?.message ?? error.problem.detail ?? error.problem.title);
          } else {
            toastProblem(error, "Couldn't allocate the donation");
          }
        },
      },
    );
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogHeader>
        <DialogTitle>Allocate donation</DialogTitle>
        <DialogDescription>
          {donation.donorName} <CodeText className="text-xs">{donation.donorCode}</CodeText> ·{" "}
          <Money amount={donation.amountUnallocated} currency={donation.currency} /> not yet allocated of{" "}
          <Money amount={donation.amount} currency={donation.currency} />
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-4">
        {serverError ? <FormAlert title="The allocation was not saved">{serverError}</FormAlert> : null}

        {projectNameLabel ? (
          <p className="text-sm">
            <span className="text-muted">Given for </span>
            {[projectNameLabel, projectTypeLabel].filter(Boolean).join(", ")}
          </p>
        ) : null}
        <Field label="Project" required hint={!query.isFetching && !query.hasNextPage && eligible.length === 0 ? `No open project is budgeted in ${donation.currency}.` : undefined}>
          {(control) => (
            <SearchableSelect
              {...control}
              value={projectId}
              onChange={(next) => setProjectId(next)}
              autoFocus={!target.projectId}
            >
              <option value="">Choose a project…</option>
              {eligible.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.title}
                </option>
              ))}
            </SearchableSelect>
          )}
        </Field>

        {projectNameLabel && !query.isError && query.hasNextPage ? (
          <Button variant="ghost" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            Load more matching projects
          </Button>
        ) : null}
        {projectNameLabel && query.isError ? (
          <Button variant="ghost" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>Couldn&apos;t load matching projects. Retry</Button>
        ) : null}

        <Field
          label="Amount"
          required
          error={split.exceeds ? `More than the unallocated balance of ${formatMoney(donation.amountUnallocated, donation.currency)}` : undefined}
        >
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              autoComplete="off"
              className="tabular"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              autoFocus={Boolean(target.projectId)}
            />
          )}
        </Field>

        <div>
          <label id={sliderId} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium">Share of the unallocated balance</span>
            <span className="tabular text-muted">{split.percent}%</span>
          </label>
          <Slider
            aria-labelledby={sliderId}
            min={0}
            max={100}
            step={5}
            value={split.percent}
            onChange={(next) => setAmount(shareOf(donation.amountUnallocated, next))}
            className="mt-2"
          />
        </div>

        <dl className="flex flex-wrap gap-x-6 gap-y-1 rounded-input border border-border bg-muted/50 p-3 text-sm">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted">Left on the donation</dt>
            <dd>
              <Money amount={split.remaining} currency={donation.currency} className="font-semibold" />
            </dd>
          </div>
          {project?.fundingGap != null ? (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-muted">Project still needs</dt>
              <dd>
                <Money amount={project.fundingGap} currency={project.currency} className="font-semibold" />
              </dd>
            </div>
          ) : null}
        </dl>
      </DialogBody>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={allocate.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={allocate.isPending} disabled={!project || !split.valid}>
          Allocate
        </Button>
      </DialogFooter>
    </form>
  );
}
