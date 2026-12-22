"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import {
  submissionRejectSchema,
  SUBMISSION_RETENTION_DAYS,
  type SubmissionReject,
  type DonationSubmission,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { bffPost } from "@/lib/bff-client";
import { schemaResolver } from "@/lib/form-resolver";
import { applyProblemToForm } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { submissionPath } from "./api";

interface Props {
  submission: DonationSubmission;
  open: boolean;
  close: () => void;
  settled: (result?: DonationSubmission, conflict?: string) => void;
}
function RejectForm({ submission, close, settled }: Props) {
  const [failure, setFailure] = useState<string>();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<{ note: string }, unknown, SubmissionReject>({
    defaultValues: { note: "" },
    resolver: schemaResolver(submissionRejectSchema),
  });
  const submit = handleSubmit(async (body) => {
    setFailure(undefined);
    try {
      const updated = await bffPost<DonationSubmission>(
        submissionPath.detail(submission.id) + "/reject",
        body,
      );
      close();
      settled(updated);
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        close();
        settled(undefined, error.message);
        return;
      }
      settled();
      if (!applyProblemToForm(error, setError, ["note"]))
        setFailure(isApiError(error) ? error.message : "Couldn’t reject this submission.");
    }
  });
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col">
      <DialogBody className="space-y-3">
        <Field label="Note for staff" optional error={errors.note?.message}>
          {(c) => <Textarea {...c} maxLength={500} {...register("note")} />}
        </Field>
        {failure && <FormAlert>{failure}</FormAlert>}
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" disabled={isSubmitting} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="danger" loading={isSubmitting}>
          Reject
        </Button>
      </DialogFooter>
    </form>
  );
}
export function RejectDialog(props: Props) {
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Reject this submission?</DialogTitle>
        <DialogDescription>
          Nothing will be recorded. The donor is not told automatically. This form and its proof are
          deleted after {SUBMISSION_RETENTION_DAYS} days.
          {props.submission.channel === "portal" &&
            " The donor will see “Not accepted” in the donor portal without your note."}
        </DialogDescription>
      </DialogHeader>
      {props.open && <RejectForm {...props} />}
    </DialogContent>
  );
}
