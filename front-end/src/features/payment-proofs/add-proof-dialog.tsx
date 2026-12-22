"use client";

import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import {
  donationProofsPath,
  proofAttachSchema,
  type DonationProofList,
  type ProofAttach,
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
import { donationKeys } from "@/features/donations/api";
import { bffPost } from "@/lib/bff-client";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError } from "@/lib/problem";
import { presignStaffProof, ProofUploadField, useProofUpload } from "./proof-upload";

function AddProofForm({ donationId, close }: { donationId: string; close: () => void }) {
  const client = useQueryClient();
  const {
    handleSubmit,
    setValue,
    clearErrors,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ProofAttach>({
    resolver: schemaResolver(proofAttachSchema),
  });
  const proof = useProofUpload(presignStaffProof, (key) => {
    setValue("key", key ?? "");
    clearErrors("key");
  });
  const submit = handleSubmit(async (body) => {
    try {
      const result = await bffPost<DonationProofList>(donationProofsPath(donationId), body);
      client.setQueryData(donationKeys.proofs(donationId), result);
      close();
    } catch (error) {
      if (proof.handleRefusal(error, "key") || applyProblemToForm(error, setError, ["key"])) return;
      if (isApiError(error) && error.slug === "too-many-proofs")
        setError("key", { message: error.message });
      else toastProblem(error, "Couldn't add the payment proof");
    } finally {
      void client.invalidateQueries({ queryKey: donationKeys.all });
    }
  });

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col">
      <DialogBody>
        <ProofUploadField
          proof={proof}
          required
          error={errors.key?.message}
          disabled={isSubmitting}
        />
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" disabled={isSubmitting} onClick={close}>
          Cancel
        </Button>
        <Button
          type="submit"
          loading={isSubmitting}
          disabled={!proof.upload || proof.blocked || !!errors.key}
        >
          Save proof
        </Button>
      </DialogFooter>
    </form>
  );
}

export function AddProofDialog({
  donationId,
  open,
  close,
}: {
  donationId: string;
  open: boolean;
  close: () => void;
}) {
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Add proof</DialogTitle>
        <DialogDescription>
          Only staff with access to this donation can view the file.
        </DialogDescription>
      </DialogHeader>
      {open && <AddProofForm donationId={donationId} close={close} />}
    </DialogContent>
  );
}
