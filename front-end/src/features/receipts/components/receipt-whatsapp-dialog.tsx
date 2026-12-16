"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { FileText } from "lucide-react";
import {
  receiptWhatsappSendSchema,
  WHATSAPP_CAPTION_MAX,
  type Receipt,
  type ReceiptWhatsappPreview,
  type ReceiptWhatsappBlocker,
  type ReceiptWhatsappSendInput,
  type ReceiptWhatsappSend,
} from "@hope/shared";
import { WhatsappIcon } from "@/components/icons/whatsapp-icon";
import { QueryError } from "@/components/query-error";
import Link from "@/components/shell/portal-link";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { applyProblemToForm } from "@/lib/form-errors";
import { formatDateTime } from "@/lib/format";
import { isApiError } from "@/lib/problem";
import { useSendReceiptWhatsapp, useWhatsappPreview } from "../hooks/use-receipts";

interface Props {
  receiptId: string;
  receipt?: Receipt;
  onClose: () => void;
}

export function ReceiptWhatsappDialog({ receiptId, receipt, onClose }: Props) {
  const query = useWhatsappPreview(receiptId, receipt);
  const row = query.data?.receipt ?? receipt;
  const [sendId] = useState(() => crypto.randomUUID());
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <WhatsappIcon className="size-5 shrink-0" /> Send receipt on WhatsApp
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {row ? `${row.receiptNo} · ${row.donorName} (${row.donorCode})` : "Receipt PDF and message"}
          </DialogDescription>
        </DialogHeader>
        {query.data ? (
          <SendForm
            receipt={query.data.receipt}
            preview={query.data.preview}
            sendId={sendId}
            onClose={onClose}
            refresh={() => void query.refetch()}
            checking={query.isFetching}
            previewError={query.isError ? query.error : null}
          />
        ) : query.isError ? (
          <DialogBody>
            <QueryError error={query.error} onRetry={() => void query.refetch()} />
          </DialogBody>
        ) : (
          <DialogBody>
            <SkeletonGroup label="WhatsApp preview" className="space-y-4">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-12" />
              <Skeleton className="h-28" />
            </SkeletonGroup>
          </DialogBody>
        )}
      </DialogContent>
    </Dialog>
  );
}

const blockers: Record<ReceiptWhatsappBlocker, string> = {
  "not-configured": "WhatsApp sending isn't set up yet. Ask an administrator.",
  "no-phone":
    "This donor has no WhatsApp number on file. Add their phone number, with the country code if it isn't Pakistani, on the donor's page.",
  voided: "This receipt has been voided and can't be sent.",
  "pdf-pending": "The receipt PDF is still being generated.",
};

function ServiceStatus({ service }: Pick<ReceiptWhatsappPreview, "service">) {
  if (!service) return null;
  if (!service.ready)
    return (
      <FormAlert tone="warning">
        The club&apos;s WhatsApp number is offline. Sending will fail until it reconnects.
      </FormAlert>
    );
  return (
    <>
      <p className="text-xs text-muted">WhatsApp connected · {service.peopleRemaining} people left today</p>
      {service.peopleRemaining === 0 && (
        <FormAlert tone="warning">Sending will be refused until {formatDateTime(service.resetAt)}.</FormAlert>
      )}
    </>
  );
}

function waitLabel(seconds: number) {
  const minutes = seconds >= 60;
  const count = minutes ? Math.ceil(seconds / 60) : seconds;
  return `Try again in ${count} ${minutes ? "minute" : "second"}${count === 1 ? "" : "s"}.`;
}

interface FormProps {
  receipt: Receipt;
  preview: ReceiptWhatsappPreview;
  sendId: string;
  onClose: () => void;
  refresh: () => void;
  checking: boolean;
  previewError: unknown;
}

function SendForm({ receipt, preview, sendId, onClose, refresh, checking, previewError }: FormProps) {
  const send = useSendReceiptWhatsapp(receipt);
  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    formState: { errors },
  } = useForm<ReceiptWhatsappSendInput, unknown, ReceiptWhatsappSend>({
    resolver: zodResolver(receiptWhatsappSendSchema),
    defaultValues: { sendId, caption: preview.caption },
  });
  const caption = useWatch({ control, name: "caption" }) ?? "";
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(0);
  const wait = Math.ceil((retryAt - now) / 1000);
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    // Use the deadline, so a throttled background tab does not extend the server's wait.
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const problem = isApiError(send.error) ? send.error : null;
  const slug = problem?.slug;
  const uncertain = slug === "whatsapp-unconfirmed";
  const blocked =
    slug === "whatsapp-no-phone" ? "no-phone" : slug === "whatsapp-not-configured" ? "not-configured" : preview.blocker;
  const disabled =
    !!blocked ||
    !preview.to ||
    !!previewError ||
    checking ||
    waiting ||
    send.isPending ||
    send.isSuccess ||
    problem?.status === 404 ||
    problem?.status === 403;

  const submit = handleSubmit((values) => {
    if (disabled) return;
    // Only a confirmed failure or an explicit resend after uncertain delivery starts a new send.
    if (uncertain || slug === "whatsapp-failed") {
      values.sendId = crypto.randomUUID();
      setValue("sendId", values.sendId);
    }
    send.mutate(values, {
      onSuccess: onClose,
      onError: (error) => {
        if (!isApiError(error)) return;
        if (error.slug === "conflict") refresh();
        if (error.slug === "validation-failed") {
          if (!applyProblemToForm(error, setError, ["caption"])) setError("caption", { message: error.message });
        }
        if (error.retryAfter) {
          const start = Date.now();
          setNow(start);
          setRetryAt(start + error.retryAfter * 1000);
        }
      },
    });
  });

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogBody className="flex flex-col gap-4 text-sm">
        <div>
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium">To</span>
            <span className="tabular">{preview.to ?? "No number on file"}</span>
          </p>
          {preview.masked && preview.to && (
            <p className="mt-1 text-xs text-muted">
              Only part of the number is shown because you didn&apos;t add this donor.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 rounded-input border border-border bg-muted px-3 py-2">
          <FileText aria-hidden="true" className="size-5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 wrap-anywhere font-medium">{preview.fileName}</span>
          <span className="text-xs text-muted">PDF</span>
        </div>
        <div>
          <Field label="Message" error={errors.caption?.message}>
            {(field) => (
              <Textarea
                {...field}
                {...register("caption")}
                autoFocus
                rows={5}
                maxLength={WHATSAPP_CAPTION_MAX}
                disabled={send.isPending}
              />
            )}
          </Field>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs">
            {caption !== preview.caption && (
              <button
                type="button"
                disabled={send.isPending}
                className="min-h-7 text-start font-medium text-primary-text underline underline-offset-4"
                onClick={() => setValue("caption", preview.caption, { shouldValidate: true })}
              >
                Use the suggested message
              </button>
            )}
            <span className="tabular ms-auto shrink-0 text-muted">
              {caption.length} / {WHATSAPP_CAPTION_MAX}
            </span>
          </div>
        </div>
        <ServiceStatus service={preview.service} />
        {preview.lastSentAt && (
          <FormAlert tone="info">
            Sent on WhatsApp on {formatDateTime(preview.lastSentAt)}. Sending again sends another message.
          </FormAlert>
        )}
        {blocked && (
          <FormAlert>
            {slug === "whatsapp-no-phone" || slug === "whatsapp-not-configured" ? problem?.message : blockers[blocked]}{" "}
            {blocked === "no-phone" && (
              <Link className="font-medium underline" href={`/donors/${receipt.donorId}`}>
                Open donor
              </Link>
            )}
          </FormAlert>
        )}
        {previewError ? <QueryError error={previewError} onRetry={refresh} /> : null}
        {send.isError &&
          slug !== "validation-failed" &&
          slug !== "whatsapp-no-phone" &&
          slug !== "whatsapp-not-configured" && (
            <FormAlert>
              {uncertain && (
                <p className="font-semibold">
                  This message may have arrived. Check with the donor before sending again.
                </p>
              )}
              {problem?.message ?? "We couldn't confirm the send. Try again."}
              {waiting && <p className="mt-1 font-medium">{waitLabel(wait)}</p>}
            </FormAlert>
          )}
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          {send.isPending ? "Close" : "Cancel"}
        </Button>
        <Button type="submit" disabled={disabled} loading={send.isPending}>
          <WhatsappIcon />
          {send.isPending
            ? "Sending…"
            : uncertain
              ? "Send again anyway"
              : send.isError && !blocked
                ? "Try again"
                : "Send on WhatsApp"}
        </Button>
      </DialogFooter>
    </form>
  );
}
