"use client";

import { useState } from "react";
import { POSSIBLE_DUPLICATE, type DonationCreate, type PaymentCreate, type SubmissionAccept } from "@hope/shared";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { isApiError } from "@/lib/problem";

/** Keep the original submit pending during confirmation. Only that exact request
 * can be confirmed, and a new submit always asks the API to check again. */
export function useDuplicateWarning() {
  const [question, setQuestion] = useState<{
    detail: string;
    answer: (confirmed: boolean) => void;
  } | null>(null);

  async function save<T extends DonationCreate | PaymentCreate | SubmissionAccept, R>(
    body: T,
    send: (values: T) => Promise<R>,
  ) {
    try {
      return await send({ ...body, warnIfDuplicate: true });
    } catch (error) {
      if (!isApiError(error) || error.status !== 409 || error.slug !== POSSIBLE_DUPLICATE)
        throw error;
      const detail = error.problem.detail ?? error.problem.title;
      const confirmed = await new Promise<boolean>((answer) => setQuestion({ detail, answer }));
      if (confirmed) return send(body);
    }
  }

  function answer(confirmed: boolean) {
    question?.answer(confirmed);
    setQuestion(null);
  }

  const dialog = (
    <ConfirmDialog
      open={!!question}
      title="This may already be recorded"
      description={question?.detail}
      cancelLabel="Go back"
      confirmLabel="Save anyway"
      onOpenChange={(open) => {
        if (!open) answer(false);
      }}
      onConfirm={() => answer(true)}
    />
  );
  return { save, dialog, confirming: !!question };
}
