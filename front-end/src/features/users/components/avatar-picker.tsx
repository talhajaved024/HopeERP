"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/form";
import { toast } from "@/components/ui/toaster";
import { UserAvatar } from "@/components/ui/user-avatar";
import { toastProblem } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { AVATAR_ACCEPT, uploadAvatar, validateAvatar } from "@/features/users/api";

/**
 * What happens to the profile picture when the form is saved. `preview` is a local object URL
 * of the chosen file, released when the choice changes.
 */
export type AvatarChoice = { kind: "keep" } | { kind: "new"; file: File; preview: string } | { kind: "remove" };

/** Tells the user why the picture was not uploaded (storage unreachable, refused file…). */
export function toastAvatarProblem(error: unknown): void {
  if (isApiError(error)) return toastProblem(error, "Couldn't upload the picture");
  toast.error("Couldn't upload the picture", { description: error instanceof Error ? error.message : undefined });
}

/** Uploads a newly chosen picture; returns the `avatarKey` to send (undefined = unchanged). */
export async function avatarKeyFor(choice: AvatarChoice): Promise<string | null | undefined> {
  if (choice.kind === "new") return uploadAvatar(choice.file);
  return choice.kind === "remove" ? null : undefined;
}

/**
 * Profile picture field for the add / edit user forms: JPEG, PNG or WebP smaller than 5 MB.
 * The picture is previewed locally and uploaded only when the form is saved.
 */
export function AvatarPicker({
  name,
  currentUrl,
  choice,
  onChange,
  disabled = false,
}: {
  name: string;
  currentUrl: string | null;
  choice: AvatarChoice;
  onChange: (choice: AvatarChoice) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  // Release the local preview when it is replaced, removed, or the form closes.
  const preview = choice.kind === "new" ? choice.preview : null;
  useEffect(() => (preview ? () => URL.revokeObjectURL(preview) : undefined), [preview]);

  const shown = choice.kind === "new" ? preview : choice.kind === "remove" ? null : currentUrl;
  const hasPicture = choice.kind === "new" || (choice.kind === "keep" && !!currentUrl);

  const pick = (picked: File | undefined) => {
    if (!picked) return;
    const problem = validateAvatar(picked);
    setError(problem);
    if (!problem) onChange({ kind: "new", file: picked, preview: URL.createObjectURL(picked) });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[13px] font-medium" id="avatar-label">
        Profile picture
      </p>
      <div className="flex items-center gap-4">
        <UserAvatar name={name || "?"} url={shown} size="lg" />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
            <ImagePlus aria-hidden="true" />
            {hasPicture ? "Change picture" : "Add picture"}
          </Button>
          {hasPicture ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => {
                setError(null);
                onChange(currentUrl ? { kind: "remove" } : { kind: "keep" });
              }}
            >
              <Trash2 aria-hidden="true" />
              Remove
            </Button>
          ) : null}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={AVATAR_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-labelledby="avatar-label"
          onChange={(event) => {
            pick(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>
      <p className="text-xs text-muted">JPEG, PNG or WebP, smaller than 5 MB. Shown as a 256 px square.</p>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}
