"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  MESSAGE_STATUSES,
  type ProjectMessage,
  type ProjectMessageDetail,
  type ProjectWhatsapp,
} from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormAlert } from "@/components/ui/form";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDateTime } from "@/lib/format";
import { detailOptions, failedDonors, fileLabel, historyOptions, stopMessage, whatsappOptions } from "./api";
import { Paged } from "./paged";

type Resend = (message: ProjectMessageDetail) => void;

function Recipients({ id, resend, options }: { id: string; resend: Resend; options?: ProjectWhatsapp }) {
  const client = useQueryClient();
  const query = useQuery(detailOptions(id));
  const [confirm, setConfirm] = useState(false);
  const stop = useMutation({
    mutationFn: () => stopMessage(id),
    onSuccess: async (message) => {
      setConfirm(false);
      const { queryKey } = detailOptions(id);
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, message);
      void client.invalidateQueries({ queryKey: historyOptions(message.projectId).queryKey });
      void client.invalidateQueries({ queryKey: whatsappOptions(message.projectId).queryKey });
    },
    onError: () => {
      setConfirm(false);
      void query.refetch();
    },
  });
  if (query.isPending) return <p role="status">Loading donors…</p>;
  if (query.isError) return <QueryError error={query.error} onRetry={query.refetch} />;
  const message = query.data;
  const failed = failedDonors(message);
  const missing = message.files.some((file) => !file.mediaId);
  return (
    <div className="space-y-3 border-t border-border p-3">
      {message.text && <p className="whitespace-pre-wrap text-muted">{message.text}</p>}
      {message.files.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {message.files.map((file, i) => (
            <HistoryFile key={file.mediaId ?? i} file={file} />
          ))}
        </div>
      )}
      <Paged items={message.recipients}>
        {(rows) => (
          <ul
            tabIndex={0}
            aria-label="Delivery by donor"
            className="max-h-80 divide-y divide-border overflow-y-auto"
          >
            {rows.map((row) => (
              <li key={row.donorId} className="space-y-1 py-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span>
                    {row.fullName} <span className="text-xs text-muted">{row.donorCode}</span>
                  </span>
                  <StatusBadge status={row.status} kind="message_status" />
                </div>
                {row.detail && <p className="text-xs text-muted">{row.detail}</p>}
                {row.nextAttemptAt && (
                  <p className="text-xs text-muted">Next attempt {formatDateTime(row.nextAttemptAt)}</p>
                )}
                {(row.status === "partial" || row.status === "unconfirmed") && (
                  <p className="text-xs font-medium">Ask the donor what arrived before sending again.</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Paged>
      {stop.isError && <FormAlert>Couldn’t stop the remaining messages. Check the latest status.</FormAlert>}
      {message.canCancel && (
        <Button variant="secondary" onClick={() => setConfirm(true)}>
          Stop the rest
        </Button>
      )}
      <ConfirmDialog
        open={confirm && message.canCancel}
        onOpenChange={setConfirm}
        title="Stop the rest?"
        description="This stops waiting messages only. Messages already sent or being sent cannot be recalled."
        destructive
        confirmLabel="Stop the rest"
        loading={stop.isPending}
        onConfirm={() => stop.mutate()}
      />
      {failed.length > 0 &&
        (missing ? (
          <p>A file was removed. Choose the files again in a new send.</p>
        ) : (
          <div>
            <Button
              variant="secondary"
              onClick={() => resend(message)}
              disabled={!options?.configured || (message.kind === "report" && !options.report?.ready)}
            >
              Send again to these {failed.length}
            </Button>
          </div>
        ))}
    </div>
  );
}

function HistoryFile({ file }: { file: ProjectMessage["files"][number] }) {
  const { statusLabel } = useLookups();
  if (!file.mediaId || !file.stage) return <span className="text-xs text-muted">File removed</span>;
  return (
    <span className="flex items-center gap-1 text-xs">
      {file.thumbUrl && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed thumbnail */}
          <img alt="" src={file.thumbUrl} className="size-9 rounded-input object-cover" />
        </>
      )}
      {statusLabel(file.stage, "image_stage")} {file.kind === "video" ? "video" : "photo"}
    </span>
  );
}

export function MessageHistory({
  projectId,
  options,
  expanded,
  expand,
  resend,
}: {
  projectId: string;
  options?: ProjectWhatsapp;
  expanded?: string;
  expand: (id?: string) => void;
  resend: Resend;
}) {
  const { statusLabel } = useLookups();
  const history = useQuery(historyOptions(projectId));
  if (history.isPending) return <p role="status">Loading earlier sends…</p>;
  if (history.isError) return <QueryError error={history.error} onRetry={history.refetch} />;
  if (!history.data.data.length) return <p className="text-muted">No messages sent yet.</p>;
  return (
    <Paged key={history.data.data[0]?.id} items={history.data.data}>
      {(messages) => (
        <ul className="space-y-2">
          {messages.map((message) => {
            const open = expanded === message.id;
            const Icon = open ? ChevronUp : ChevronDown;
            const sender = options?.numbers?.find((n) => n.id === message.from)?.name ?? message.from;
            const total = Object.values(message.counts).reduce((a, b) => a + b, 0);
            const done = total - message.counts.waiting - message.counts.sending;
            return (
              <li key={message.id} className="rounded-input border border-border">
                <Button
                  variant="ghost"
                  aria-expanded={open}
                  className="block h-auto w-full space-y-1 p-3 text-start font-normal whitespace-normal"
                  onClick={() => expand(open ? undefined : message.id)}
                >
                  <span className="flex items-center justify-between gap-2 font-medium">
                    {message.kind === "report"
                      ? "Completion report " + message.reportNo
                      : fileLabel(message.files)}
                    <Icon aria-hidden className="size-4 shrink-0" />
                  </span>
                  <span className="block text-xs text-muted">
                    {formatDateTime(message.createdAt)}
                    {message.createdByName && " · " + message.createdByName} · From {sender}
                  </span>
                  <span className="block text-sm font-medium text-primary-text">
                    {MESSAGE_STATUSES.filter((s) => message.counts[s])
                      .map((s) => message.counts[s] + " " + statusLabel(s, "message_status").toLowerCase())
                      .join(", ")}
                  </span>
                </Button>
                {message.active && total > 0 && (
                  <div className="px-3 pb-2">
                    <Progress value={done} max={total} aria-label="Donors processed" />
                  </div>
                )}
                {open && <Recipients id={message.id} resend={resend} options={options} />}
              </li>
            );
          })}
        </ul>
      )}
    </Paged>
  );
}
