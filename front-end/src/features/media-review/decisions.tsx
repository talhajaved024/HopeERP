"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  familyRejectSchema, uploadsApproveSchema, uploadsRejectSchema, type FamilySubmission,
  type ProjectUpload, type UploadsApprove,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { projectKeys } from "@/features/projects/api";
import { bffPost } from "@/lib/bff-client";
import { toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError } from "@/lib/problem";
import { reviewKeys } from "./api";

type Decision =
  | { family: string; note?: string }
  | { items: UploadsApprove["items"]; note?: string };

async function decide(input: Decision) {
  if ("family" in input) {
    const path = "/family-submissions/" + input.family;
    if (input.note) await bffPost<FamilySubmission>(path + "/reject", familyRejectSchema.parse({ note: input.note }));
    else await bffPost<FamilySubmission>(path + "/approve");
  } else if (input.note) {
    const body = uploadsRejectSchema.parse({ ids: input.items.map(item => item.id), note: input.note });
    await bffPost<{ data: ProjectUpload[] }>("/project-uploads/reject", body);
  } else {
    await bffPost<{ data: ProjectUpload[] }>("/project-uploads/approve", uploadsApproveSchema.parse(input));
  }
}

export function useDecision(reset: (decided?: string) => void) {
  const client = useQueryClient();
  const [rejecting, setRejecting] = useState<Decision>();
  const [conflict, setConflict] = useState("");
  function clear(decided?: string) {
    setRejecting(undefined);
    reset(decided);
  }
  const mutation = useMutation({
    mutationFn: decide,
    onMutate: () => setConflict(""),
    onSuccess: (_, decision) => {
      clear("items" in decision && decision.items.length === 1 ? decision.items[0]?.id : undefined);
      toast.success(decision.note ? "Rejected" : "Approved");
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) {
        clear();
        setConflict(error.message);
      } else toastProblem(error, "Couldn’t save the decision");
    },
    onSettled: async () => {
      await Promise.all([reviewKeys.all, projectKeys.all, ["dashboard"]].map(queryKey => client.invalidateQueries({ queryKey })));
    },
  });
  return {
    conflict,
    busy: mutation.isPending,
    approve: mutation.mutate,
    reject: setRejecting,
    rejection: rejecting && (
      <RejectDialog decision={rejecting} close={() => setRejecting(undefined)} busy={mutation.isPending}
        save={note => mutation.mutate({ ...rejecting, note })} />
    ),
  };
}

function RejectDialog({ decision, busy, close, save }: {
  decision: Decision; busy: boolean; close: () => void; save: (note: string) => void;
}) {
  const count = "family" in decision ? "this family" : decision.items.length === 1 ? "this file" : decision.items.length + " files";
  const { register, handleSubmit, formState: { errors } } = useForm<{ note: string }>({
    resolver: schemaResolver("family" in decision ? familyRejectSchema : uploadsRejectSchema.pick({ note: true })),
  });
  return (
    <Dialog open onOpenChange={() => !busy && close()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Reject {count}?</DialogTitle>
          <DialogDescription>The sender will see your reason. This decision is final.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(({ note }) => save(note))} noValidate>
          <DialogBody>
            <Field label="Reason" required error={errors.note?.message}>
              {control => <Textarea {...control} {...register("note")} maxLength={500} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
            <Button type="submit" variant="danger" loading={busy}>Reject</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
