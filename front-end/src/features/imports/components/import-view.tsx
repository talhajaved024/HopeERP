"use client";

import { useReadOnly } from "@/components/shell/session-context";
import { useLookups } from "@/components/shell/lookups-context";
import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleCheck,
  Download,
  FileUp,
  LoaderCircle,
  RotateCcw,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { useQueryState } from "nuqs";
import { IMPORT_COLUMNS, type ImportBatch, type ImportReport } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { FormAlert } from "@/components/ui/form";
import { Money } from "@/components/ui/money";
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
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { formatDateTime } from "@/lib/format";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";
import { donationKeys } from "@/features/donations/api";
import { donorKeys } from "@/features/donors/api";
import {
  commitImport,
  fetchImport,
  fetchImports,
  importKeys,
  IN_PROGRESS,
  templateCsv,
  uploadSpreadsheet,
} from "@/features/imports/api";

/** A decision per possible duplicate: an existing donor's id, or "new". Undefined = not decided. */
type Decisions = Record<string, string | undefined>;
const NEW = "new";

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: "danger" | "warning";
}) {
  return (
    <div className="rounded-input border border-border p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd
        className={cn(
          "tabular mt-0.5 text-xl font-semibold",
          tone && `tone-${tone} text-[color-mix(in_oklab,var(--tone)_62%,var(--text))]`,
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([templateCsv()], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "hope-import-template.csv";
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function Report({ batch, report }: { batch: ImportBatch; report: ImportReport }) {
  const readOnly = useReadOnly();
  const queryClient = useQueryClient();
  const [decisions, setDecisions] = useState<Decisions>({});
  const undecided = report.reviews.filter((review) => decisions[review.key] === undefined).length;

  const commit = useMutation({
    mutationFn: () =>
      commitImport(
        batch.id,
        report.reviews.map((review) => ({
          key: review.key,
          donorId: decisions[review.key] === NEW ? null : (decisions[review.key] ?? null),
        })),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: importKeys.all }),
    onError: (error) => {
      const detail = isApiError(error)
        ? (error.problem.errors?.[0]?.message ?? error.problem.detail)
        : undefined;
      if (detail) toast.error("The import was not started", { description: detail });
      else toastProblem(error, "Couldn't start the import");
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Tile label="Rows in the file" value={report.rows} />
        <Tile label="Donations to import" value={report.donations} />
        <Tile label="New donors" value={report.donorsToCreate} />
        <Tile label="Existing donors matched" value={report.donorsToMerge} />
        <Tile
          label="Possible duplicates"
          value={report.donorsToReview}
          tone={report.donorsToReview > 0 ? "warning" : undefined}
        />
        <Tile
          label="Rows rejected"
          value={report.rejected}
          tone={report.rejected > 0 ? "danger" : undefined}
        />
      </dl>

      {report.totals.length > 0 ? (
        <p className="text-sm">
          <span className="text-muted">Totals to import: </span>
          {report.totals.map((total, index) => (
            <span key={total.currency}>
              {index > 0 ? " · " : ""}
              <Money
                amount={total.pledged}
                currency={total.currency}
                className="font-medium"
              />{" "}
              pledged,{" "}
              <Money amount={total.paid} currency={total.currency} className="font-medium" /> paid (
              {report.payments} {report.payments === 1 ? "payment" : "payments"})
            </span>
          ))}
        </p>
      ) : null}
      {report.warnings > 0 ? (
        <FormAlert tone="info">
          {report.warnings} phone{" "}
          {report.warnings === 1 ? "number or country" : "numbers or countries"} could not be read
          and will be left blank. The rows themselves are still imported.
        </FormAlert>
      ) : null}

      {report.reviews.length > 0 ? (
        <section aria-labelledby="import-reviews">
          <h3 id="import-reviews" className="text-sm font-semibold">
            Possible duplicates — choose for each
          </h3>
          <p className="mb-3 text-sm text-muted">
            These names in the file are very close to donors already in the system. Nothing is
            merged without your decision.
          </p>
          <ul className="flex flex-col gap-3">
            {report.reviews.map((review) => (
              <li key={review.key}>
                <fieldset className="rounded-input border border-border p-3">
                  <legend className="px-1 text-sm font-medium">
                    {review.name}
                    <span className="font-normal text-muted">
                      {review.email ? ` · ${review.email}` : ""} · {review.rows}{" "}
                      {review.rows === 1 ? "row" : "rows"}
                    </span>
                  </legend>
                  <div className="flex flex-col gap-2">
                    {review.candidates.map((candidate) => (
                      <label key={candidate.id} className="flex items-start gap-2.5 text-sm">
                        <input
                          type="radio"
                          name={`review-${review.key}`}
                          checked={decisions[review.key] === candidate.id}
                          onChange={() =>
                            setDecisions((d) => ({ ...d, [review.key]: candidate.id }))
                          }
                          className="mt-0.5 size-4 accent-primary"
                        />
                        <span>
                          Same person as <span className="font-medium">{candidate.fullName}</span>{" "}
                          <CodeText className="text-xs text-muted">{candidate.donorCode}</CodeText>
                          <span className="block text-xs text-muted">
                            {candidate.email ?? "No email on file"} ·{" "}
                            {Math.round(candidate.similarity * 100)}% name match
                          </span>
                        </span>
                      </label>
                    ))}
                    <label className="flex items-start gap-2.5 text-sm">
                      <input
                        type="radio"
                        name={`review-${review.key}`}
                        checked={decisions[review.key] === NEW}
                        onChange={() => setDecisions((d) => ({ ...d, [review.key]: NEW }))}
                        className="mt-0.5 size-4 accent-primary"
                      />
                      <span>A different person — create a new donor</span>
                    </label>
                  </div>
                </fieldset>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {report.rejectedRows.length > 0 ? (
        <section aria-labelledby="import-rejected">
          <h3 id="import-rejected" className="mb-2 text-sm font-semibold">
            Rejected rows — these will not be imported
          </h3>
          <TableContainer className="max-h-80 overflow-y-auto rounded-input border border-border">
            <Table>
              <TableCaption>Rows that cannot be imported, with the reason</TableCaption>
              <TableHeader>
                <tr>
                  <TableHead className="w-20">Row</TableHead>
                  <TableHead>Donor</TableHead>
                  <TableHead>Reason</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {report.rejectedRows.map((row) => (
                  <TableRow key={row.rowNo}>
                    <TableCell className="tabular">{row.rowNo}</TableCell>
                    <TableCell>{row.donorName ?? <span className="text-muted">—</span>}</TableCell>
                    <TableCell>{row.reason}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {report.rejected > report.rejectedRows.length ? (
            <p className="mt-1.5 text-xs text-muted">
              Showing the first {report.rejectedRows.length} of {report.rejected}. Fix them in the
              spreadsheet and upload the corrected rows as a separate file.
            </p>
          ) : null}
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button
          onClick={() => commit.mutate()}
          loading={commit.isPending}
          disabled={readOnly || report.valid === 0 || undecided > 0}
        >
          <Upload aria-hidden="true" />
          Import {report.donations} {report.donations === 1 ? "donation" : "donations"}
        </Button>
        <p className="text-sm text-muted" aria-live="polite">
          {report.valid === 0
            ? "There is nothing valid to import."
            : undecided > 0
              ? `${undecided} possible ${undecided === 1 ? "duplicate needs" : "duplicates need"} a decision first.`
              : "All rows are imported together, or none are."}
        </p>
      </div>
    </div>
  );
}

function Batch({ id, onReset }: { id: string; onReset: () => void }) {
  const { statusLabel } = useLookups();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: importKeys.detail(id),
    queryFn: ({ signal }) => fetchImport(id, signal),
    // Poll while the server is analysing or committing.
    refetchInterval: (q) =>
      q.state.data && IN_PROGRESS.includes(q.state.data.status) ? 1000 : false,
  });
  const batch = query.data;
  const [announced, setAnnounced] = useState(false);
  if (batch?.status === "committed" && !announced) {
    // Imported donors and donations must show up in the lists straight away.
    setAnnounced(true);
    void queryClient.invalidateQueries({ queryKey: donorKeys.all });
    void queryClient.invalidateQueries({ queryKey: donationKeys.all });
    void queryClient.invalidateQueries({ queryKey: importKeys.list() });
  }

  if (query.isPending) return <TableSkeleton rows={4} columns={3} />;
  if (query.isError || !batch)
    return <QueryError error={query.error} onRetry={() => void query.refetch()} />;

  return (
    <CardContent className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <span className="font-medium">{batch.filename}</span>{" "}
          <span className="text-muted">
            · {batch.rowCount} {batch.rowCount === 1 ? "row" : "rows"} · uploaded{" "}
            {formatDateTime(batch.createdAt)}
          </span>
        </p>
        <Button variant="ghost" size="sm" onClick={onReset}>
          <RotateCcw aria-hidden="true" />
          Upload another file
        </Button>
      </div>

      {IN_PROGRESS.includes(batch.status) ? (
        <p className="flex items-center gap-2 text-sm" role="status">
          <LoaderCircle className="size-4 animate-spin text-muted" aria-hidden="true" />
          {statusLabel(batch.status, "import_status")}…
        </p>
      ) : null}

      {batch.status === "failed" ? (
        <FormAlert title="This import failed">{batch.error ?? "Nothing was imported."}</FormAlert>
      ) : null}

      {batch.status === "committed" && batch.result ? (
        <FormAlert tone="success" icon={<CircleCheck aria-hidden="true" />} title="Import complete">
          {batch.result.donations} {batch.result.donations === 1 ? "donation" : "donations"} and{" "}
          {batch.result.payments} {batch.result.payments === 1 ? "payment" : "payments"} imported ·{" "}
          {batch.result.donorsCreated} new {batch.result.donorsCreated === 1 ? "donor" : "donors"} ·{" "}
          {batch.result.donorsMerged} existing{" "}
          {batch.result.donorsMerged === 1 ? "donor" : "donors"} matched ·{" "}
          {batch.result.rowsSkipped} rejected {batch.result.rowsSkipped === 1 ? "row" : "rows"}{" "}
          skipped. Every imported record is marked IMPORT in the audit log.
        </FormAlert>
      ) : null}

      {batch.status === "ready" && batch.report ? (
        <Report key={batch.id} batch={batch} report={batch.report} />
      ) : null}
    </CardContent>
  );
}

/** Upload → dry-run report → commit (docs/01-frontend.md §4, `/admin/import`). */
export function ImportView() {
  const readOnly = useReadOnly();
  const [importId, setImportId] = useQueryState("id", { defaultValue: "", history: "replace" });
  const inputRef = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const recent = useQuery({
    queryKey: importKeys.list(),
    queryFn: ({ signal }) => fetchImports(signal),
  });

  const upload = useMutation({
    mutationFn: (file: File) => uploadSpreadsheet(file),
    onSuccess: (queued) => void setImportId(queued.importId),
    onError: (error) => {
      const detail = isApiError(error)
        ? (error.problem.errors?.[0]?.message ?? error.problem.detail)
        : error instanceof Error
          ? error.message
          : undefined;
      toast.error("The file was not accepted", { description: detail });
    },
  });
  const choose = (file: File | undefined) => {
    if (!file || readOnly) return;
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") {
      toast.error("Choose a CSV file", {
        description: "In Excel or Google Sheets: File → Save as / Download → CSV.",
      });
      return;
    }
    upload.mutate(file);
  };

  return (
    <>
      <PageHeader
        title="Import"
        description="Bring the existing tracking spreadsheet into the system. You see exactly what will happen before anything is saved."
        actions={
          <Button variant="secondary" onClick={downloadTemplate}>
            <Download aria-hidden="true" />
            Template
          </Button>
        }
      />

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{importId ? "Review and import" : "Upload a CSV file"}</CardTitle>
              <CardDescription>
                {importId
                  ? "Nothing is saved until you press Import."
                  : "One row per donation. Up to 5 MB and 20,000 rows per file."}
              </CardDescription>
            </div>
          </CardHeader>

          {importId ? (
            <Batch key={importId} id={importId} onReset={() => void setImportId(null)} />
          ) : (
            <CardContent className="flex flex-col gap-5">
              <div
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  setDropping(true);
                }}
                onDragLeave={() => setDropping(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDropping(false);
                  choose(event.dataTransfer.files[0]);
                }}
                className={cn(
                  "flex flex-col items-center gap-3 rounded-input border border-dashed border-border bg-muted/50 px-4 py-8 text-center transition-colors",
                  dropping && "border-primary bg-primary/10",
                )}
              >
                <FileUp className="size-7 text-muted" aria-hidden="true" />
                <p className="text-sm text-muted">Drop the CSV file here, or choose it.</p>
                <Button
                  disabled={readOnly}
                  loading={upload.isPending}
                  onClick={() => inputRef.current?.click()}
                >
                  Choose file
                </Button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Choose a CSV file to import"
                  onChange={(event) => {
                    choose(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </div>

              <details className="text-sm">
                <summary className="cursor-pointer rounded-sm font-medium">
                  Columns the file can have
                </summary>
                <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  {IMPORT_COLUMNS.map((column) => (
                    <li key={column.key}>
                      <span className="font-medium">{column.label}</span>
                      {column.required ? <span className="text-danger"> (required)</span> : null}
                      {column.aliases.length > 0 ? (
                        <span className="text-muted">
                          {" "}
                          — also: {column.aliases.map((a) => a.replace(/_/g, " ")).join(", ")}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-muted">
                  Dates are read day first (03/08/2026 is 3 August). Amounts may have commas. A
                  payment is recorded only when “Payment amount” is filled in. Currency defaults to
                  PKR.
                </p>
              </details>
            </CardContent>
          )}
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent imports</CardTitle>
              <CardDescription>The last twenty files.</CardDescription>
            </div>
          </CardHeader>
          {recent.isPending ? (
            <TableSkeleton rows={3} columns={4} />
          ) : recent.isError ? (
            <QueryError error={recent.error} onRetry={() => void recent.refetch()} />
          ) : recent.data.data.length === 0 ? (
            <p className="flex items-center gap-2 px-4 pb-5 text-sm text-muted sm:px-6">
              <TriangleAlert className="size-4" aria-hidden="true" />
              No files have been imported yet.
            </p>
          ) : (
            <TableContainer>
              <Table>
                <TableCaption>Recent imports</TableCaption>
                <TableHeader>
                  <tr>
                    <TableHead>File</TableHead>
                    <TableHead className="hidden sm:table-cell">Uploaded</TableHead>
                    <TableHead className="text-end">Rows</TableHead>
                    <TableHead>Status</TableHead>
                  </tr>
                </TableHeader>
                <TableBody>
                  {recent.data.data.map((batch) => (
                    <TableRow key={batch.id}>
                      <TableCell>
                        <button
                          type="button"
                          onClick={() => void setImportId(batch.id)}
                          className="rounded-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
                        >
                          {batch.filename}
                        </button>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted sm:table-cell">
                        {formatDateTime(batch.createdAt)}
                      </TableCell>
                      <TableCell className="tabular text-end">{batch.rowCount}</TableCell>
                      <TableCell>
                        <StatusBadge status={batch.status} kind="import_status" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Card>
      </div>
    </>
  );
}
