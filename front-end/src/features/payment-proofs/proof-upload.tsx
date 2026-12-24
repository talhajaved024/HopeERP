"use client";

import { Progress } from "@/components/ui/progress";
import { TextTooltip } from "@/components/ui/tooltip";
import { useEffect, useRef, useState } from "react";
import { FileText, Upload } from "lucide-react";
import {
  PROOF_MAX_BYTES,
  PROOF_MIME_TYPES,
  proofPresignSchema,
  type ImagePresigned,
  type ProofPresign,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { prepareImage } from "@/features/projects/image-upload";
import { bffPost } from "@/lib/bff-client";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";

type Presign = (body: ProofPresign, signal: AbortSignal) => Promise<ImagePresigned>;

export const presignStaffProof: Presign = (body, signal) =>
  bffPost("/donation-proof-uploads", body, { signal });

function putFile(
  url: string,
  file: Blob,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    // Only the signed PUT needs XHR, for byte progress. No cross-origin credentials.
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && !signal.aborted)
        progress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.timeout = 300_000;
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error()));
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new Error());
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.send(file);
  });
}

type Upload = {
  file: File;
  status: "invalid" | "preparing" | "uploading" | "failed" | "ready";
  error?: string;
  percent?: number;
  preview?: string;
};

/** Lives with the form so that Back, Review and refused saves keep the same file and key. */
export function useProofUpload(presign: Presign, onKey: (key: string | undefined) => void) {
  const [upload, setUpload] = useState<Upload | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const preview = upload?.preview;
  useEffect(() => (preview ? () => URL.revokeObjectURL(preview) : undefined), [preview]);

  async function choose(file: File | null) {
    active.current?.abort();
    onKey(undefined);
    if (!file) {
      setUpload(null);
      return;
    }

    if (
      !PROOF_MIME_TYPES.some((mime) => mime === file.type) ||
      file.size === 0 ||
      file.size > PROOF_MAX_BYTES
    ) {
      const error =
        file.size === 0
          ? "Choose a file that isn't empty."
          : file.size > PROOF_MAX_BYTES
            ? "The file must be at most 10 MB"
            : "Use a JPEG, PNG or WebP image, or a PDF";
      setUpload({ file, status: "invalid", error });
      return;
    }
    active.current = new AbortController();
    const { signal } = active.current;
    setUpload({ file, status: "preparing" });
    try {
      const pdf = file.type === "application/pdf";
      const blob = pdf ? file : await prepareImage(file);
      if (signal.aborted) return;
      const body = proofPresignSchema.parse({ bytes: blob.size, mimeType: blob.type });
      const { key, uploadUrl } = await presign(body, signal);
      if (signal.aborted) return;
      const progress = (percent: number) => setUpload({ file, status: "uploading", percent });
      progress(0);
      await putFile(uploadUrl, blob, signal, progress);
      if (signal.aborted) return;
      setUpload({ file, status: "ready", preview: pdf ? undefined : URL.createObjectURL(blob) });
      onKey(key);
    } catch (error) {
      if (signal.aborted) return;
      const message = isApiError(error)
        ? error.message
        : "Couldn't upload this file. Retry or choose another file.";
      setUpload({ file, status: "failed", error: message });
    }
  }

  /** A refused file is gone. A scanner outage leaves the upload available for
   * another save, without asking for a new URL or transferring the file again. */
  function handleRefusal(error: unknown, field: "key" | "proofKey") {
    if (!upload || !isApiError(error)) return false;
    const issue = error.problem.errors?.find((e) => e.path.replace(/^body\./, "") === field);
    if (!issue) return false;
    if (error.status === 422) {
      onKey(undefined);
      setUpload({ file: upload.file, status: "invalid", error: issue.message });
    } else if (error.status === 503 && error.slug === "virus-scan-unavailable") {
      setUpload({ ...upload, error: issue.message });
    } else return false;
    return true;
  }

  return { upload, choose, handleRefusal, blocked: !!upload && upload.status !== "ready" };
}

export function ProofUploadField({
  proof,
  error,
  required,
  disabled,
}: {
  proof: ReturnType<typeof useProofUpload>;
  error?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const [dragging, setDragging] = useState(false);
  const { upload, choose } = proof;
  const message = upload?.error ?? error;
  useEffect(() => {
    if (message) picker.current?.focus();
  }, [message]);

  return (
    <Field
      label="Payment proof"
      optional={!required}
      required={required}
      hint="Bank slip or screenshot: image or PDF, up to 10 MB"
      error={message}
    >
      {(control) => (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 rounded-input border border-dashed border-border p-3",
            dragging && "border-primary bg-muted",
          )}
          onDragOver={(event) => {
            event.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file && !disabled) void choose(file);
          }}
        >
          <input
            {...control}
            ref={input}
            type="file"
            accept={PROOF_MIME_TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            disabled={disabled}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void choose(file);
            }}
          />
          {upload ? (
            <div role="status" className="flex w-full min-w-0 items-center gap-3 text-sm">
              {upload.preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- temporary local preview
                <img
                  className="h-12 w-16 rounded-input object-contain"
                  src={upload.preview}
                  alt="Payment proof preview"
                />
              ) : (
                <FileText className="size-6 shrink-0 text-primary-text" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <TextTooltip className="block max-w-full truncate font-medium" label={upload.file.name}>
                  {upload.file.name}
                </TextTooltip>
                {upload.status === "ready" && (
                  <p className="text-xs text-muted">Uploaded{upload.preview ? "" : " · PDF"}</p>
                )}
                {(upload.status === "preparing" || upload.status === "uploading") && (
                  <>
                    <span className="text-xs">
                      {upload.status === "preparing"
                        ? "Preparing file…"
                        : "Uploading… " + upload.percent + "%"}
                    </span>
                    <Progress
                      aria-label="Uploading payment proof"
                      className="w-full"
                      max={100}
                      value={upload.percent}
                    />
                  </>
                )}
              </div>
            </div>
          ) : null}
          <Button
            ref={picker}
            size="sm"
            variant="secondary"
            disabled={disabled}
            aria-describedby={control["aria-describedby"]}
            onClick={() => input.current?.click()}
          >
            <Upload aria-hidden="true" /> {upload ? "Replace" : "Choose file"}
          </Button>
          {!upload && <span className="text-sm text-muted">or drop a file here</span>}
          {upload && (upload.status === "failed" || (upload.status === "ready" && error)) && (
            <Button
              size="sm"
              variant="secondary"
              disabled={disabled}
              onClick={() => void choose(upload.file)}
            >
              Retry
            </Button>
          )}
          {upload && (
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                void choose(null);
                picker.current?.focus();
              }}
            >
              Remove
            </Button>
          )}
        </div>
      )}
    </Field>
  );
}
