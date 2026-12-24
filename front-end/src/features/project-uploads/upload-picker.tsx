"use client";

import { Progress } from "@/components/ui/progress";
import { useCallback, useRef, useState } from "react";
import { Camera, Film, Images, Send } from "lucide-react";
import {
  MEDIA_CAPTION_MAX, PROJECT_VIDEO_MAX_BYTES, PROJECT_VIDEO_MAX_SECONDS, PROJECT_VIDEO_MIME_TYPES, type ImageStage,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FieldError } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { IMAGE_ACCEPT } from "@/features/projects/image-upload";
import type { UploadTarget } from "./send-file";
import { useUploadQueue } from "./use-upload-queue";

type StageLabels = Record<ImageStage, string>;

function StagePicker({ labels, stage, choose }: { labels: StageLabels; stage?: ImageStage; choose: (value: ImageStage) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm">When was this taken?</legend>
      <div className="grid grid-cols-3 gap-2">
        {(Object.keys(labels) as ImageStage[]).map(value => (
          <Button key={value} className="h-12 px-1" aria-pressed={stage === value}
            variant={stage === value ? "primary" : "secondary"} onClick={() => choose(value)}>{labels[value]}</Button>
        ))}
      </div>
    </fieldset>
  );
}

function ChosenFile({ file }: { file: File }) {
  const preview = useCallback((node: HTMLImageElement | null) => {
    if (!node) return;
    const url = URL.createObjectURL(file);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!file.type.startsWith("image/")) return <Film aria-hidden className="size-6 shrink-0 text-muted" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a local file, revoked as soon as this row leaves the queue
    <img alt={`Preview of ${file.name}`} className="size-16 shrink-0 rounded-input object-cover" ref={preview} />
  );
}

function FileButton({ camera, choose, desktop }: { camera?: boolean; desktop?: boolean; choose: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const label = camera ? "Take photo" : desktop ? "Choose files" : "Choose from phone";
  return (
    <>
      <input hidden type="file" ref={input} aria-label={label} capture={camera ? "environment" : undefined}
        multiple={!camera} accept={camera ? IMAGE_ACCEPT : [IMAGE_ACCEPT, ...PROJECT_VIDEO_MIME_TYPES].join(",")}
        onChange={event => {
          choose(Array.from(event.target.files ?? []));
          event.target.value = "";
        }} />
      <Button variant="secondary" className="h-12" onClick={() => input.current?.click()}>
        {camera ? <Camera aria-hidden /> : <Images aria-hidden />}{label}
      </Button>
    </>
  );
}

export function UploadPicker({ labels, target, desktop }: { labels: StageLabels; target: UploadTarget; desktop?: boolean }) {
  const [stage, setStage] = useState<ImageStage>();
  const { items, choose, send, discard, change } = useUploadQueue(target);
  const count = items.filter(item => item.state === "ready").length;
  return (
    <div className="grid min-w-0 gap-3">
      <StagePicker labels={labels} stage={stage} choose={setStage} />
      {stage && (
        <>
          <div className="grid gap-2 sm:grid-cols-2" onDragOver={event => event.preventDefault()}
            onDrop={event => {
              event.preventDefault();
              choose(stage, Array.from(event.dataTransfer.files));
            }}>
            {desktop && <p className="rounded-input border border-dashed border-border p-3 text-sm text-muted sm:col-span-2">Drop photos or videos here, or choose files.</p>}
            <FileButton camera choose={files => choose(stage, files)} />
            <FileButton desktop={desktop} choose={files => choose(stage, files)} />
          </div>
          <p className="text-xs leading-5 text-muted">JPEG, PNG or WebP photos. MP4, MOV or WebM videos up to {PROJECT_VIDEO_MAX_BYTES / 1024 ** 2} MB and {PROJECT_VIDEO_MAX_SECONDS / 60} minutes each.</p>
        </>
      )}
      {items.map(({ id, file, stage: when, caption, state, progress, error }) => (
        <div key={id} className="grid min-w-0 gap-2 rounded-input border border-border p-3 text-sm">
          <div className="flex items-center gap-3">
            {state !== "invalid" && <ChosenFile file={file} />}
            <p className="font-medium [overflow-wrap:anywhere]">{labels[when]} · {file.name}</p>
          </div>
          {(state === "ready" || state === "failed") && (
            <Field label="Caption" optional>
              {control => <Input {...control} className="h-11 text-base" maxLength={MEDIA_CAPTION_MAX} value={caption}
                onChange={event => change(id, { caption: event.target.value })} />}
            </Field>
          )}
          {error && <FieldError>{error}</FieldError>}
          {state === "queued" && <span role="status">Waiting to send…</span>}
          {state === "sending" && (
            <div className="flex items-center gap-2 tabular-nums">
              <Progress className="min-w-0 flex-1" aria-label={file.name} max={100} value={progress} />{progress}%
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button className="h-11" variant="ghost" onClick={() => discard(id)}>Cancel</Button>
            {state === "failed" && <Button className="h-11" onClick={() => send(id)}>Try again</Button>}
          </div>
        </div>
      ))}
      {count > 0 && <Button className="h-12" onClick={() => send()}><Send aria-hidden />Send {count} {count === 1 ? "file" : "files"}</Button>}
    </div>
  );
}
