"use client";

import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Ban, Eye, MoreHorizontal, ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import type { IpBlock, SecurityAnomaly } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { Pager } from "@/components/pager";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PagerSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { formatDateTime } from "@/lib/format";
import { toastProblem } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";
import {
  useAddBlock,
  useAnomalyPage,
  useAnomalyEvents,
  useBlocks,
  useLiftBlock,
  useResolveAnomaly,
  type AnomalyFilters,
} from "@/features/security/api";

const SUBJECT_TYPE: Record<SecurityAnomaly["subjectType"], string> = {
  ip: "IP address",
  network: "Network",
  account: "Account",
  fingerprint: "Client fingerprint",
};

/** How long a block lasts; null = until lifted. */
const DURATIONS: { value: string; label: string; minutes: number | null }[] = [
  { value: "60", label: "1 hour", minutes: 60 },
  { value: "1440", label: "24 hours", minutes: 1440 },
  { value: "10080", label: "7 days", minutes: 10080 },
  { value: "forever", label: "Until lifted", minutes: null },
];

const blockable = (a: SecurityAnomaly) =>
  (a.subjectType === "ip" || a.subjectType === "network") && !a.blocked;

function BlockState({ anomaly }: { anomaly: SecurityAnomaly }) {
  if (!anomaly.blocked) return <span className="text-muted">—</span>;
  return (
    <Badge tone="danger">
      <Ban aria-hidden="true" />
      {anomaly.blockedUntil ? `Until ${formatDateTime(anomaly.blockedUntil)}` : "Until lifted"}
    </Badge>
  );
}

interface RowActions {
  onEvents: (a: SecurityAnomaly) => void;
  onBlock: (network: string) => void;
  onResolve: (a: SecurityAnomaly) => void;
  kindLabel: (code: string) => string;
}

function buildColumns({
  onEvents,
  onBlock,
  onResolve,
  kindLabel,
}: RowActions): ColumnDef<SecurityAnomaly>[] {
  return [
    {
      id: "lastSeen",
      header: "Last seen",
      cell: ({ row }) => (
        <span className="tabular whitespace-nowrap text-muted">
          {formatDateTime(row.original.lastSeen)}
        </span>
      ),
    },
    {
      id: "severity",
      header: "Severity",
      cell: ({ row }) => <StatusBadge status={row.original.severity} kind="anomaly_severity" />,
    },
    {
      id: "kind",
      header: "Anomaly",
      cell: ({ row }) => (
        <div className="min-w-40">
          <span className="font-medium">{kindLabel(row.original.kind)}</span>
          {row.original.status === "resolved" ? (
            <p className="text-xs text-muted">Resolved {formatDateTime(row.original.resolvedAt)}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: "subject",
      header: "Source / target",
      cell: ({ row }) => (
        <div className="min-w-40">
          <CodeText className="break-all text-xs">{row.original.subject}</CodeText>
          <p className="text-xs text-muted">{SUBJECT_TYPE[row.original.subjectType]}</p>
        </div>
      ),
    },
    {
      id: "events",
      header: "Events",
      meta: { align: "end" },
      cell: ({ row }) => <span className="tabular">{row.original.eventCount}</span>,
    },
    {
      id: "blocked",
      header: "Blocked",
      meta: { className: "hidden lg:table-cell" },
      cell: ({ row }) => <BlockState anomaly={row.original} />,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "end", className: "w-12" },
      cell: ({ row }) => {
        const a = row.original;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${kindLabel(a.kind)} from ${a.subject}`}
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56">
              <DropdownMenuItem onSelect={() => onEvents(a)}>
                <Eye aria-hidden="true" />
                View events
              </DropdownMenuItem>
              {blockable(a) ? (
                <DropdownMenuItem tone="danger" onSelect={() => onBlock(a.subject)}>
                  <Ban aria-hidden="true" />
                  Block this {a.subjectType === "ip" ? "address" : "network"}
                </DropdownMenuItem>
              ) : null}
              {a.status === "open" ? (
                <DropdownMenuItem onSelect={() => onResolve(a)}>
                  <ShieldCheck aria-hidden="true" />
                  Mark resolved
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];
}

function EventsDialog({
  anomaly,
  onClose,
}: {
  anomaly: SecurityAnomaly | null;
  onClose: () => void;
}) {
  const events = useAnomalyEvents(anomaly?.id ?? null);
  const { statusLabel } = useLookups();
  return (
    <Dialog open={anomaly !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        {anomaly ? (
          <>
            <DialogHeader>
              <DialogTitle>{statusLabel(anomaly.kind, "anomaly_kind")}</DialogTitle>
              <DialogDescription>
                {SUBJECT_TYPE[anomaly.subjectType]}{" "}
                <CodeText className="text-xs">{anomaly.subject}</CodeText> · first seen{" "}
                {formatDateTime(anomaly.firstSeen)} · {anomaly.eventCount}{" "}
                {anomaly.eventCount === 1 ? "event" : "events"}
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="pb-6">
              {events.isPending ? (
                <TableSkeleton rows={6} columns={4} />
              ) : events.isError ? (
                <QueryError error={events.error} onRetry={() => void events.refetch()} />
              ) : (
                <table className="w-full table-fixed text-sm">
                  <caption className="sr-only">Events of this anomaly, newest first</caption>
                  <thead>
                    <tr className="text-xs text-muted">
                      <th scope="col" className="w-36 py-1.5 text-start font-medium">
                        When
                      </th>
                      <th scope="col" className="w-36 py-1.5 text-start font-medium">
                        What
                      </th>
                      <th scope="col" className="w-32 py-1.5 text-start font-medium">
                        From
                      </th>
                      <th scope="col" className="py-1.5 text-start font-medium">
                        Details
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.data.data.map((e) => (
                      <tr key={e.id} className="border-t border-border align-top">
                        <td className="tabular py-1.5 pe-2 text-xs text-muted">
                          {formatDateTime(e.occurredAt)}
                        </td>
                        <td className="py-1.5 pe-2">
                          {statusLabel(e.kind, "security_event")}
                          {e.count > 1 ? <span className="text-muted"> ×{e.count}</span> : null}
                        </td>
                        <td className="py-1.5 pe-2 font-mono text-xs break-all">{e.ip ?? "—"}</td>
                        <td className="py-1.5 text-xs break-words">
                          {e.target ? <p>Account: {e.target}</p> : null}
                          {e.detail ? <p className="font-mono">{e.detail}</p> : null}
                          <p className="text-muted">
                            {e.method} {e.path}
                            {e.userAgent ? ` · ${e.userAgent}` : ""}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DialogBody>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function BlockDialog({ network, onClose }: { network: string | null; onClose: () => void }) {
  const add = useAddBlock();
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <Dialog open={network !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm">
        {network !== null ? (
          <form
            aria-label="Block an address"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const duration =
                DURATIONS.find((d) => d.value === form.get("duration")) ?? DURATIONS[0];
              add.mutate(
                {
                  network: String(form.get("network") ?? ""),
                  reason: String(form.get("reason") ?? ""),
                  minutes: duration?.minutes ?? null,
                },
                {
                  onSuccess: () => {
                    toast.success("Address blocked");
                    onClose();
                  },
                  onError: (error) => {
                    // Field errors next to their fields; anything else as a toast.
                    const found = Object.fromEntries(
                      (isApiError(error) ? (error.problem.errors ?? []) : []).map((e) => [
                        e.path.replace(/^body\./, ""),
                        e.message,
                      ]),
                    );
                    setErrors(found);
                    if (Object.keys(found).length === 0)
                      toastProblem(error, "Couldn't block the address");
                  },
                },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>Block an address</DialogTitle>
              <DialogDescription>
                Every request from it is refused. Your own address is never blocked by the rules,
                but can be by hand.
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-4">
              <Field
                label="IP address or network"
                required
                error={errors.network}
                hint="For example 203.0.113.7 or 203.0.113.0/24"
              >
                {(control) => (
                  <Input
                    {...control}
                    name="network"
                    defaultValue={network}
                    autoComplete="off"
                    spellCheck={false}
                  />
                )}
              </Field>
              <Field label="For how long" required>
                {(control) => (
                  <Select {...control} name="duration" defaultValue="1440">
                    {DURATIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Reason" required error={errors.reason}>
                {(control) => (
                  <Input
                    {...control}
                    name="reason"
                    maxLength={300}
                    defaultValue={network ? "Seen in the anomalies" : ""}
                  />
                )}
              </Field>
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={onClose} disabled={add.isPending}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={add.isPending}>
                <Ban aria-hidden="true" />
                Block
              </Button>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function BlocksCard({ onAdd }: { onAdd: () => void }) {
  const blocks = useBlocks();
  const { statusLabel } = useLookups();
  // Automatic blocks name their rule ("Automatic: password_spraying"): show its label.
  const reasonText = (reason: string) =>
    reason.replace(
      /^Automatic: ([a-z_]+)$/,
      (_m, kind: string) => `Automatic: ${statusLabel(kind, "anomaly_kind")}`,
    );
  const lift = useLiftBlock();
  const rows = blocks.data?.data ?? [];
  const columns: ColumnDef<IpBlock>[] = [
    {
      id: "network",
      header: "Address / network",
      cell: ({ row }) => <CodeText className="text-xs">{row.original.network}</CodeText>,
    },
    {
      id: "reason",
      header: "Reason",
      cell: ({ row }) => (
        <div className="min-w-40">
          <span>{reasonText(row.original.reason)}</span>
          <p className="text-xs text-muted">
            {row.original.automatic
              ? "Blocked automatically"
              : `By ${row.original.createdByName ?? "an administrator"}`}
          </p>
          {row.original.onAllowlist ? (
            <p className="text-xs font-medium text-warning">
              {row.original.automatic
                ? "Not applied to the allowlisted office addresses in it"
                : "Also applies to allowlisted office addresses"}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "since",
      header: "Since",
      meta: { className: "hidden md:table-cell" },
      cell: ({ row }) => (
        <span className="tabular text-muted">{formatDateTime(row.original.createdAt)}</span>
      ),
    },
    {
      id: "until",
      header: "Until",
      cell: ({ row }) => (
        <span className="tabular whitespace-nowrap">
          {row.original.expiresAt ? formatDateTime(row.original.expiresAt) : "Lifted by hand"}
        </span>
      ),
    },
    {
      id: "lift",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "end" },
      cell: ({ row }) => (
        <Button
          variant="secondary"
          size="sm"
          loading={lift.isPending && lift.variables === row.original.id}
          onClick={() =>
            lift.mutate(row.original.id, {
              onSuccess: () => toast.success(`${row.original.network} unblocked`),
              onError: (error) => toastProblem(error, "Couldn't unblock"),
            })
          }
        >
          <ShieldOff aria-hidden="true" />
          Unblock
        </Button>
      ),
    },
  ];
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Blocked addresses</CardTitle>
          <CardDescription>
            Refused before any other work. Automatic blocks lengthen for repeat offenders.
          </CardDescription>
        </div>
        <Button variant="secondary" size="sm" onClick={onAdd}>
          <Ban aria-hidden="true" />
          Block address
        </Button>
      </CardHeader>
      {blocks.isError ? (
        <QueryError error={blocks.error} onRetry={() => void blocks.refetch()} />
      ) : (
        <DataTable
          loading={blocks.isPending}
          skeletonRows={3}
          columns={columns}
          data={rows}
          getRowId={(b) => b.id}
          caption="Blocked addresses"
          empty={
            <EmptyState
              icon={ShieldCheck}
              title="Nothing is blocked"
              description="Addresses blocked by the rules or by hand appear here."
            />
          }
        />
      )}
    </Card>
  );
}

/** Super admins only (`security:manage`): attacks on the sign-in page, and blocked addresses. */
export function AnomaliesView() {
  const { statuses, statusLabel } = useLookups();
  const [filters, setFilters] = useState<AnomalyFilters>({ status: "open", kind: "" });
  // The page position (this screen keeps its filters in memory, not in the URL).
  const [after, setAfter] = useState("");
  const [viewing, setViewing] = useState<SecurityAnomaly | null>(null);
  const [blocking, setBlocking] = useState<string | null>(null);
  const resolve = useResolveAnomaly();
  const pager = useCursorPager(JSON.stringify(filters), after, (cursor) => setAfter(cursor ?? ""));
  const query = useAnomalyPage(filters, pager.cursor);
  const anomalies = query.data?.data ?? [];
  const turningPage = query.isFetching && query.isPlaceholderData;
  const refreshing = query.isFetching && !query.isPending && !query.isPlaceholderData;

  const columns = buildColumns({
    onEvents: setViewing,
    onBlock: setBlocking,
    onResolve: (a) =>
      resolve.mutate(a.id, {
        onSuccess: () => toast.success("Marked resolved"),
        onError: (error) => toastProblem(error, "Couldn't resolve"),
      }),
    kindLabel: (code) => statusLabel(code, "anomaly_kind"),
  });

  return (
    <>
      <PageHeader
        title="Anomalies"
        description="Attacks on the sign-in page and the API: injection attempts, password guessing and spraying, floods and stolen sessions. Updates every 30 seconds."
      />

      <div className="flex flex-col gap-4">
        <Card>
          <div
            className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
            role="search"
            aria-label="Filter anomalies"
          >
            <div className="w-full sm:w-40">
              <Select
                aria-label="Filter by status"
                value={filters.status}
                onChange={(event) =>
                  setFilters((f) => ({
                    ...f,
                    status: event.target.value as AnomalyFilters["status"],
                  }))
                }
              >
                <option value="open">Open</option>
                <option value="resolved">Resolved</option>
                <option value="">All</option>
              </Select>
            </div>
            <div className="w-full sm:w-64">
              <Select
                aria-label="Filter by kind"
                value={filters.kind}
                onChange={(event) => setFilters((f) => ({ ...f, kind: event.target.value }))}
              >
                <option value="">All kinds</option>
                {statuses("anomaly_kind").map((k) => (
                  <option key={k.code} value={k.code}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div
            className={cn("transition-opacity", refreshing && "opacity-60")}
            aria-busy={query.isFetching}
          >
            {query.isError ? (
              <QueryError error={query.error} onRetry={() => void query.refetch()} />
            ) : (
              <>
                <DataTable
                  loading={query.isPending || query.isPlaceholderData}
                  columns={columns}
                  data={anomalies}
                  getRowId={(a) => a.id}
                  caption="Anomalies"
                  empty={
                    pager.hasPrevious ? null : (
                      <EmptyState
                        icon={ShieldAlert}
                        title={filters.status === "open" ? "No open anomalies" : "No anomalies"}
                        description="Suspicious activity detected by the API appears here."
                      />
                    )
                  }
                />
                {query.isPending ? (
                  <PagerSkeleton />
                ) : (
                  <Pager
                    pager={pager}
                    count={anomalies.length}
                    pageSize={GRID_PAGE_SIZE}
                    nextCursor={query.data?.nextCursor ?? null}
                    noun="anomaly record"
                    loading={turningPage}
                  />
                )}
              </>
            )}
          </div>
        </Card>

        <BlocksCard onAdd={() => setBlocking("")} />
      </div>

      <EventsDialog anomaly={viewing} onClose={() => setViewing(null)} />
      <BlockDialog network={blocking} onClose={() => setBlocking(null)} />
    </>
  );
}
