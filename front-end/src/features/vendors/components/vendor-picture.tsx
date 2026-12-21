"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, Trash2 } from "lucide-react";
import type { ImagePresigned, VendorImageSlot } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { IMAGE_ACCEPT, prepareImage, validateImageFile } from "@/features/projects/image-upload";
import { bffPost } from "@/lib/bff-client";

export const pictures = [
  { slot: "photo", field: "photoKey", image: "photo", label: "Vendor picture" },
  { slot: "cnic_front", field: "cnicFrontKey", image: "cnicFront", label: "CNIC front" },
  { slot: "cnic_back", field: "cnicBackKey", image: "cnicBack", label: "CNIC back" },
] as const;
export type PictureField = (typeof pictures)[number]["field"];
// Absent means unchanged. Null explicitly removes an existing image.
export type PictureChoice = { file: File; preview: string } | null;

export async function uploadPicture(slot: VendorImageSlot, file: File) {
  const blob = await prepareImage(file);
  const { key, uploadUrl } = await bffPost<ImagePresigned>("/vendors/image-uploads", {
    slot,
    mimeType: blob.type,
    bytes: blob.size,
  });
  const result = await fetch(uploadUrl, {
    method: "PUT",
    body: blob,
    headers: { "content-type": blob.type },
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!result.ok) throw new Error("Upload failed");
  return key;
}

export function VendorPicture({
  label,
  current,
  choice,
  onChange,
  error,
  disabled,
  showLatest,
}: {
  label: string;
  current?: string;
  choice?: PictureChoice;
  onChange: (choice: PictureChoice | undefined) => void;
  error?: string;
  disabled: boolean;
  showLatest?: boolean;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const choose = (element: HTMLInputElement) => {
    const file = element.files?.[0];
    element.value = "";
    if (!file) return;
    const message = validateImageFile(file);
    setProblem(message);
    if (!message) onChange({ file, preview: URL.createObjectURL(file) });
  };
  const picker = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (error) picker.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const preview = choice?.preview;
  useEffect(() => (preview ? () => URL.revokeObjectURL(preview) : undefined), [preview]);
  const shown = choice === undefined ? current : preview;
  return (
    <Field
      latest={
        showLatest ? (current ? "Image on file" : choice ? "No image" : undefined) : undefined
      }
      label={label}
      error={problem ?? error}
    >
      {(control) => (
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-input border border-border bg-muted">
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview or short-lived private thumbnail
              <img
                src={shown}
                className="size-full object-contain"
                alt={label + " preview"}
                referrerPolicy="no-referrer"
              />
            ) : (
              <ImagePlus className="size-5 text-fg/75" aria-hidden="true" />
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            <input
              {...control}
              type="file"
              ref={input}
              accept={IMAGE_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              disabled={disabled}
              onChange={(event) => choose(event.target)}
            />
            <input
              hidden
              ref={camera}
              type="file"
              accept={IMAGE_ACCEPT}
              capture="environment"
              disabled={disabled}
              onChange={(event) => choose(event.target)}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={disabled}
              ref={picker}
              aria-label={(shown ? "Replace " : "Choose image for ") + label}
              aria-describedby={control["aria-describedby"]}
              onClick={() => input.current?.click()}
            >
              {shown ? "Replace" : "Choose image"}
            </Button>
            <Button
              variant="secondary"
              size="icon-sm"
              className="sm:hidden"
              disabled={disabled}
              aria-label={"Take a photo for " + label}
              onClick={() => camera.current?.click()}
            >
              <Camera aria-hidden="true" />
            </Button>
            {shown && (
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                aria-label={"Remove " + label}
                onClick={() => {
                  setProblem(null);
                  onChange(current ? null : undefined);
                }}
              >
                <Trash2 aria-hidden="true" />
                Remove
              </Button>
            )}
          </div>
        </div>
      )}
    </Field>
  );
}
