"use client";

import { SearchableSelect } from "@/components/ui/combobox";
import { useState } from "react";
import { useReadOnly } from "@/components/shell/session-context";
import Link from "@/components/shell/portal-link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, FolderCheck } from "lucide-react";
import { useQueryState } from "nuqs";
import type { Project } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, FormAlert } from "@/components/ui/form";
import { FormWithPreviewSkeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { formatDate, formatDateTime } from "@/lib/format";
import { useDebouncedValue } from "@/lib/hooks";
import { isApiError } from "@/lib/problem";
import {
  fetchCompletionReport,
  fetchProjectImages,
  generateCompletionReport,
  normalizeProjectFilters,
  projectKeys,
  reportDownloadUrl,
  reportPreviewUrl,
} from "@/features/projects/api";
import { useUploadStatus } from "@/features/projects/components/project-uploads";
import { useProjectList } from "@/features/projects/hooks/use-projects";
import { waitForJob } from "@/features/receipts/api";

const COMPLETED = normalizeProjectFilters({ status: "completed" });
const SUMMARY_MAX = 4000;
const PREVIEW_DEBOUNCE_MS = 700;

/** Summary, live preview and PDF generation for one completed project. */
function ReportBuilder({ project }: { project: Project }) {
  const readOnly = useReadOnly();
  const queryClient = useQueryClient();
  const reportQuery = useQuery({
    queryKey: projectKeys.report(project.id),
    queryFn: ({ signal }) => fetchCompletionReport(project.id, signal),
  });
  const imagesQuery = useQuery({
    queryKey: projectKeys.images(project.id),
    queryFn: ({ signal }) => fetchProjectImages(project.id, signal),
  });

  // null = not edited yet: show (and preview) the stored summary.
  const [draft, setDraft] = useState<string | null>(null);
  const summary = draft ?? reportQuery.data?.summary ?? "";
  const previewSummary = useDebouncedValue(summary, PREVIEW_DEBOUNCE_MS);
  const [generating, setGenerating] = useState(false);

  const { waitingAfter } = useUploadStatus(project.id);
  const hasAfterPhoto = imagesQuery.data?.data.some((image) => image.stage === "after") ?? false;
  const report = reportQuery.data ?? null;

  const generate = useMutation({
    mutationFn: () => generateCompletionReport(project.id, summary),
    onSuccess: (queued) => {
      setGenerating(true);
      const refresh = () => {
        setGenerating(false);
        void queryClient.invalidateQueries({ queryKey: projectKeys.report(project.id) });
      };
      void queryClient.invalidateQueries({ queryKey: projectKeys.report(project.id) });
      toast.promise(waitForJob(queued.jobId).finally(refresh), {
        loading: `Generating ${queued.reportNo}…`,
        success: `${queued.reportNo} is ready to download`,
        error: (error: unknown) =>
          `${queued.reportNo}: ${error instanceof Error ? error.message : "the PDF could not be generated"}`,
      });
    },
    onError: (error) => {
      const detail = isApiError(error)
        ? (error.problem.errors?.[0]?.message ?? error.problem.detail)
        : undefined;
      if (detail) toast.error("The report was not generated", { description: detail });
      else toastProblem(error, "Couldn't generate the report");
    },
  });

  if (reportQuery.isPending || imagesQuery.isPending) return <FormWithPreviewSkeleton />;
  if (reportQuery.isError)
    return <QueryError error={reportQuery.error} onRetry={() => void reportQuery.refetch()} />;
  if (imagesQuery.isError)
    return <QueryError error={imagesQuery.error} onRetry={() => void imagesQuery.refetch()} />;

  return (
    <CardContent className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex flex-col gap-4">
        {hasAfterPhoto ? null : (
          <FormAlert tone="warning" title="An approved After photo is needed">
            {waitingAfter ? "An After photo is waiting for approval. Check its status on the " : "Add an After photo and wait for approval on the "}
            <Link
              href={`/projects/${project.id}`}
              className="font-medium underline underline-offset-4"
            >
              project page
            </Link>
            , then come back.
          </FormAlert>
        )}

        <Field
          label="Summary"
          optional
          hint={`Printed on the report. ${summary.length} / ${SUMMARY_MAX} characters.`}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={8}
              maxLength={SUMMARY_MAX}
              value={summary}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="What was built, who it serves, and anything a donor should know."
            />
          )}
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => generate.mutate()}
            loading={generate.isPending || generating}
            disabled={readOnly || !hasAfterPhoto}
          >
            <FileText aria-hidden="true" />
            {report ? "Generate again" : "Generate PDF"}
          </Button>
          {report?.pdfReady && !generating ? (
            <Button variant="secondary" asChild>
              <a href={reportDownloadUrl(project.id)}>
                <Download aria-hidden="true" />
                Download <CodeText>{report.reportNo}</CodeText>
              </a>
            </Button>
          ) : null}
        </div>
        {report ? (
          <p className="text-xs text-muted">
            Last generated {formatDateTime(report.generatedAt)} · {report.familiesServed}{" "}
            {report.familiesServed === 1 ? "family" : "families"} served. Generating again replaces
            it.
          </p>
        ) : null}
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium">Preview</p>
        {hasAfterPhoto ? (
          <iframe
            title={`Preview of the completion report for ${project.title}`}
            src={reportPreviewUrl(project.id, previewSummary)}
            sandbox=""
            referrerPolicy="no-referrer"
            className="h-[70dvh] w-full rounded-input border border-border bg-white"
          />
        ) : (
          <div className="flex h-48 items-center justify-center rounded-input border border-dashed border-border text-sm text-muted">
            The preview appears once the project has an approved After photo.
          </div>
        )}
      </div>
    </CardContent>
  );
}

/** Completion-report builder for completed projects (docs/01-frontend.md §4, `/reports`). */
export function ReportsView() {
  const [projectId, setProjectId] = useQueryState("project", {
    defaultValue: "",
    history: "replace",
  });
  const query = useProjectList(COMPLETED);
  const projects = query.data?.pages.flatMap((page) => page.data) ?? [];
  const selected = projects.find((project) => project.id === projectId) ?? null;

  return (
    <>
      <PageHeader
        title="Reports"
        description="Completion reports for finished projects: project facts, families served, donors and before/after photos."
      />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Completion report</CardTitle>
            <CardDescription>
              {selected
                ? `Completed ${selected.completionDate ? formatDate(selected.completionDate) : ""}`
                : "Choose a completed project."}
            </CardDescription>
          </div>
          {projects.length > 0 ? (
            <div className="w-full sm:w-80">
              <SearchableSelect
                value={selected?.id ?? ""}
                onChange={(next) => void setProjectId(next || null)}
                aria-label="Project"
              >
                <option value="">Choose a project…</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.projectCode} — {project.title}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          ) : null}
        </CardHeader>

        {query.isPending ? (
          <FormWithPreviewSkeleton />
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : projects.length === 0 ? (
          <EmptyState
            icon={FolderCheck}
            title="No completed projects yet"
            description="A completion report can be generated once a project is marked completed."
          />
        ) : selected ? (
          // Keyed so the summary draft never leaks from one project to the next.
          <ReportBuilder key={selected.id} project={selected} />
        ) : (
          <EmptyState
            icon={FileText}
            title="Choose a project"
            description="Pick a completed project above to build its report."
          />
        )}
        {query.hasNextPage ? (
          <div className="border-t border-border px-4 py-3">
            <Button
              variant="ghost"
              size="sm"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              Load more projects
            </Button>
          </div>
        ) : null}
      </Card>
    </>
  );
}
