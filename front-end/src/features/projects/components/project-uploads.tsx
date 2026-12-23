"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ImagePresigned, ImageStage, UploadInReview } from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import Link from "@/components/shell/portal-link";
import { useCan, useSession } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { pendingSummary, reviewKeys } from "@/features/media-review/api";
import { UploadPreview } from "@/features/project-uploads/preview";
import { UploadPicker } from "@/features/project-uploads/upload-picker";
import { bffDelete, bffGet, bffPost } from "@/lib/bff-client";
import { toastProblem } from "@/lib/form-errors";
import { can } from "@/lib/rbac";
import { projectKeys, projectPaths } from "../api";

export function useUploadStatus(id: string) {
  const { permissions, user, viewAs } = useSession();
  const reviewer = can(permissions, "media:review");
  const writer = useCan("projects:write");
  const client = useQueryClient();
  const own = useQuery({
    queryKey: [...projectKeys.uploads(id), user.id, viewAs?.id],
    queryFn: ({ signal }) => bffGet<{ data: UploadInReview[] }>(projectPaths.uploads(id), signal),
    enabled: writer,
    gcTime: 0,
    refetchInterval: query => query.state.data?.data.some(item => item.status === "processing") ? 5000 : 50 * 60_000,
  });
  const pending = useQuery({
    queryKey: reviewKeys.pending(id),
    queryFn: ({ signal }) => pendingSummary(id, signal),
    enabled: reviewer,
    gcTime: 0,
  });
  // A reviewer's file disappears from /uploads when processing finishes. Re-read the
  // approved collections even when several files complete at different times.
  const previous = useRef<UploadInReview[]>([]);
  useEffect(() => {
    const rows = own.data?.data;
    if (!rows) return;
    if (previous.current.some(item => item.status === "processing" && !rows.some(row => row.id === item.id && row.status === "processing"))) {
      for (const queryKey of [projectKeys.images(id), projectKeys.videos(id), projectKeys.report(id), reviewKeys.all])
        void client.invalidateQueries({ queryKey });
    }
    previous.current = rows;
  }, [client, own.data, id]);
  const uploads = writer ? own.data?.data ?? [] : [];
  const waitingAfter = (reviewer && pending.data?.after) || uploads.some(item =>
    item.kind === "image" && item.stage === "after" && (item.status === "pending" || item.status === "processing"));
  return { uploads, own, pending, reviewer, waitingAfter };
}

export function ProjectUploads({ id, canWrite, needsAfter }: { id: string; canWrite: boolean; needsAfter: boolean }) {
  const client = useQueryClient();
  const { statuses, statusLabel } = useLookups();
  const { uploads, own, pending, reviewer, waitingAfter } = useUploadStatus(id);
  const [limit, setLimit] = useState(20);
  const path = projectPaths.uploads(id);
  const refresh = () => {
    for (const queryKey of [projectKeys.uploads(id), projectKeys.images(id), projectKeys.videos(id), reviewKeys.all])
      void client.invalidateQueries({ queryKey });
  };
  const remove = useMutation({
    mutationFn: (uploadId: string) => bffDelete("/project-uploads/" + uploadId),
    onError: error => toastProblem(error),
    onSettled: refresh,
  });
  const labels = Object.fromEntries(statuses("image_stage").map(s => [s.code, s.label])) as Record<ImageStage, string>;
  return (
    <>
      {reviewer && (
        <Link href={"/media-review?project=" + id} className="self-start py-1 text-sm font-medium text-primary-text hover:underline">
          {pending.data ? pending.data.count + " waiting for review" : "Review photos and videos"}
        </Link>
      )}
      {canWrite && <UploadPicker desktop labels={labels} target={{
        presign: (body, signal) => bffPost<ImagePresigned>(path + "/presign", body, { signal }),
        confirm: async (body, signal) => {
          try {
            await bffPost<UploadInReview>(path, body, { signal });
            toast.success(reviewer ? "Added" : "Sent for approval");
          } finally {
            refresh();
          }
        },
      }} />}
      {canWrite && own.isError && <QueryError error={own.error} onRetry={own.refetch} />}
      {canWrite && uploads.length > 0 && (
        <section className="grid gap-2" aria-label="Your uploads waiting for approval">
          <h3 className="text-sm font-semibold">Your uploads waiting for approval</h3>
          {uploads.slice(0, limit).map(item => (
            <article key={item.id} className="flex flex-wrap items-center gap-3 border-b border-border pb-2 text-sm">
              <UploadPreview item={item} />
              <div className="grid min-w-32 flex-1 gap-1 [overflow-wrap:anywhere]">
                <p>{statusLabel(item.stage, "image_stage")} · {item.kind === "video" ? "Video" : "Photo"}</p>
                <StatusBadge status={item.status} kind="review_status" />
                {item.caption && <p className="whitespace-pre-wrap">{item.caption}</p>}
                {(item.failure || item.decisionNote) && <p className="whitespace-pre-wrap">{item.failure || item.decisionNote}</p>}
              </div>
              {item.status !== "rejected" && item.status !== "approved" && (
                <Button variant="danger-ghost" disabled={remove.isPending} onClick={() => remove.mutate(item.id)}>Remove</Button>
              )}
            </article>
          ))}
          {limit < uploads.length && <Button variant="secondary" onClick={() => setLimit(limit + 20)}>Show more</Button>}
        </section>
      )}
      {needsAfter && waitingAfter && <p className="text-sm">An After photo is waiting. The completion report needs an approved After photo.</p>}
    </>
  );
}
