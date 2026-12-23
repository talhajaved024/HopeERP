"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import type { ImagePresigned, LookupTone, ReviewStatus, UploadInReview, VendorProjectDetail } from "@hope/shared";
import Loading from "@/app/vendor/loading";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormAlert } from "@/components/ui/form";
import { ToneBadge } from "@/components/ui/status-badge";
import { UploadPreview } from "@/features/project-uploads/preview";
import { UploadPicker } from "@/features/project-uploads/upload-picker";
import { toastProblem } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { vendorRequest } from "@/lib/vendor-client";
import { FamilyForm } from "./family-form";
import { Batches, ProjectTitle, ReadError, vendorProjectsKey } from "./projects";

// Vendor accounts have no lookup endpoint.
const stages = { before: "Before", during: "During", after: "After" };
const states: Record<ReviewStatus, { label: string; tone: LookupTone }> = {
  processing: { label: "Being prepared", tone: "info" },
  pending: { label: "Waiting for approval", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Not accepted", tone: "danger" },
  failed: { label: "Couldn't be used", tone: "danger" },
};

function Review({ status, note, remove }: { status: ReviewStatus; note: string | null; remove: () => void }) {
  return (
    <>
      {note && <p className="whitespace-pre-wrap text-sm">{note}</p>}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <ToneBadge {...states[status]} />
        {status !== "approved" && status !== "rejected" && (
          <Button variant="danger-ghost" className="h-11 px-2" onClick={remove}><Trash2 aria-hidden />Remove</Button>
        )}
      </div>
    </>
  );
}

export function Project({ vendorId, id }: { vendorId: string; id: string }) {
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const [busy, setBusy] = useState(false);
  const path = "/projects/" + encodeURIComponent(id);
  const query = useQuery({
    queryKey: [...vendorProjectsKey(vendorId), id],
    queryFn: ({ signal }) => vendorRequest<VendorProjectDetail>(path, { signal }),
    refetchInterval: q => q.state.data?.media.some(item => item.status === "processing") ? 5000 : false,
  });
  const refresh = () => void client.invalidateQueries({ queryKey: vendorProjectsKey(vendorId) });
  async function withdraw() {
    if (!removing) return;
    setBusy(true);
    try {
      await vendorRequest(removing, { method: "DELETE" });
    } catch (error) {
      toastProblem(error, "Couldn’t remove this item");
    } finally {
      setBusy(false);
      setRemoving(undefined);
      refresh();
    }
  }
  const project = query.data;
  if (query.isError && (!project || (isApiError(query.error) && [401, 403, 404].includes(query.error.status))))
    return <ReadError error={query.error} retry={query.refetch} />;
  if (!project) return <Loading />;
  return (
    <>
      <ProjectTitle detail project={project} />
      {query.isError && <ReadError error={query.error} retry={query.refetch} />}
      {project.canSend ? (
        <Card className="grid min-w-0 gap-2 p-4">
          <CardTitle>Send photos and videos</CardTitle>
          <UploadPicker labels={stages} target={{
            presign: (body, signal) => vendorRequest<ImagePresigned>(path + "/uploads/presign", { method: "POST", body, signal })
              .catch((error: unknown) => {
                if (isApiError(error) && error.slug === "project-closed") refresh();
                throw error;
              }),
            confirm: (body, signal) => vendorRequest<UploadInReview>(path + "/uploads", { method: "POST", body, signal }).finally(refresh),
          }} />
        </Card>
      ) : <FormAlert tone="warning">This project was cancelled.</FormAlert>}

      <Card className="grid gap-3 p-4">
        <CardTitle>Photos and videos</CardTitle>
        {!project.media.length && <p className="text-sm text-muted">You haven’t sent any photos or videos yet.</p>}
        <Batches items={project.media} render={item => (
          <article key={item.id} className="grid gap-2 border-t border-border pt-3">
            <div className="flex gap-3">
              <UploadPreview item={item} />
              <div className="grid content-center gap-1 text-sm">
                <p className="font-semibold">{stages[item.stage]} · {item.kind === "video" ? "Video" : "Photo"}</p>
                {item.caption && <p className="whitespace-pre-wrap">{item.caption}</p>}
              </div>
            </div>
            <Review status={item.status} note={item.failure || item.decisionNote} remove={() => setRemoving("/uploads/" + item.id)} />
          </article>
        )} />
      </Card>

      <Card className="grid gap-3 p-4">
        <CardTitle>Families</CardTitle>
        <p className="text-sm text-muted">HOPE Club checks these before they count.</p>
        {project.canSend && (adding ? (
          <FamilyForm path={path + "/families"} close={() => setAdding(false)} refresh={refresh} />
        ) : (
          <Button variant="secondary" className="h-12" onClick={() => setAdding(true)}><Plus aria-hidden />Add family</Button>
        ))}
        <Batches items={project.families} render={family => (
          <article key={family.id} className="grid gap-2 border-t border-border pt-3 text-sm">
            <h3 className="font-semibold">{family.headOfFamily}</h3>
            <p className="tabular-nums">{family.familyCount} {family.familyCount === 1 ? "family" : "families"}
              {family.peopleCount != null && ` · ${family.peopleCount} ${family.peopleCount === 1 ? "person" : "people"}`}</p>
            {family.contact && <p>{family.contact}</p>}
            {family.notes && <p className="whitespace-pre-wrap">{family.notes}</p>}
            <Review status={family.status} note={family.decisionNote} remove={() => setRemoving("/families/" + family.id)} />
          </article>
        )} />
      </Card>
      <ConfirmDialog open={!!removing} onOpenChange={() => setRemoving(undefined)} destructive loading={busy}
        title={removing?.startsWith("/families/") ? "Remove this family?" : "Remove this file?"}
        description="This can’t be undone." confirmLabel="Remove" onConfirm={withdraw} />
    </>
  );
}
