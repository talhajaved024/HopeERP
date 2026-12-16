"use client";

import { useState } from "react";
import { COMPLETION_REASON_MAX, COMPLETION_REASON_MIN, type Project } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format";

/**
 * Asked before a project is completed with less allocated than its estimated cost. The reason
 * is stored on the project and in the audit log, with the figures at that moment.
 */
export function CompletionReasonDialog({
  project,
  shortfall,
  loading,
  onConfirm,
  onCancel,
}: {
  /** The project being completed; null keeps the dialog closed. */
  project: Project | null;
  shortfall: string | null;
  loading: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={project !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        {/* Mounted per opening, so an earlier reason is never carried over to another project. */}
        {project ? <ReasonForm project={project} shortfall={shortfall} loading={loading} onConfirm={onConfirm} onCancel={onCancel} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ReasonForm({
  project,
  shortfall,
  loading,
  onConfirm,
  onCancel,
}: {
  project: Project;
  shortfall: string | null;
  loading: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const tooShort = reason.trim().length < COMPLETION_REASON_MIN;
  const money = (amount: string | null) => formatMoney(amount ?? "0.00", project.currency);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTouched(true);
        if (!tooShort) onConfirm(reason.trim());
      }}
    >
      <DialogHeader>
        <DialogTitle>Complete {project.projectCode} below its estimated cost?</DialogTitle>
        <DialogDescription>{project.title}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <FormAlert tone="warning" title={`${money(shortfall)} short of the estimated cost`}>
          {money(project.allocated)} is allocated to this project, of an estimated {money(project.estimatedCost)}.
        </FormAlert>
        <Field
          label="Why is it being completed anyway?"
          required
          error={touched && tooShort ? `Give a reason of at least ${COMPLETION_REASON_MIN} characters` : undefined}
          hint="For example: the work cost less than estimated. Kept on the project and in the audit log."
        >
          {(control) => (
            <Textarea
              {...control}
              rows={4}
              autoFocus
              maxLength={COMPLETION_REASON_MAX}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onCancel} disabled={loading}>
          Cancel
        </Button>
        <Button type="submit" loading={loading}>
          Complete project
        </Button>
      </DialogFooter>
    </form>
  );
}
