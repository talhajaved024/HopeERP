"use client";

import { useCan } from "@/components/shell/session-context";

import { useRef, useState, type DragEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Images, Play, Trash2, Upload } from "lucide-react";
import type { DonationMedia } from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { cn } from "@/lib/utils";
import {
  MEDIA_ACCEPT,
  deleteDonationMedia,
  donationMediaKey,
  fetchDonationMedia,
  updateDonationMedia,
  uploadDonationMedia,
  validateMediaFile,
} from "@/features/donations/media";

/** Signed links live an hour; refresh the listing well before they lapse. */
const REFRESH_MS = 20 * 60_000;
const CAPTION_MAX = 500;

interface UploadInProgress {
  id: string;
  name: string;
  percent: number;
}

function Tile({ media, onOpen }: { media: DonationMedia; onOpen: () => void }) {
  const what = media.kind === "video" ? "video" : "photo";
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${what}${media.caption ? `: ${media.caption}` : ""}`}
      className="group relative block aspect-[4/3] w-full overflow-hidden rounded-input border border-border bg-muted"
    >
      {media.kind === "image" && media.thumbUrl ? (
        // Signed storage URLs change on every listing, so next/image cannot cache them.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={media.thumbUrl}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <span className="auth-backdrop absolute inset-0 grid place-items-center">
          <span className="inline-flex size-10 items-center justify-center rounded-full bg-white/15 text-white">
            <Play className="size-5 translate-x-0.5" aria-hidden="true" />
          </span>
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pt-6 pb-1.5 text-start text-xs font-medium text-white">
        {media.kind === "video" ? "Video" : "Photo"}
        {media.caption ? ` · ${media.caption}` : ""}
      </span>
    </button>
  );
}

/** Preview with the caption editor; staff who cannot edit only see the preview. */
function MediaDialog({
  donationId,
  media,
  canWrite,
  onClose,
  onDelete,
}: {
  donationId: string;
  media: DonationMedia;
  canWrite: boolean;
  onClose: () => void;
  onDelete?: () => void;
}) {
  const queryClient = useQueryClient();
  const [caption, setCaption] = useState(media.caption ?? "");
  const save = useMutation({
    mutationFn: () => updateDonationMedia(donationId, media.id, { caption: caption.trim() || null }),
    onSuccess: () => {
      toast.success("Caption saved");
      void queryClient.invalidateQueries({ queryKey: donationMediaKey(donationId) });
      onClose();
    },
    onError: (error) => toastProblem(error, "Couldn't save the caption"),
  });
  const changed = caption.trim() !== (media.caption ?? "");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{media.kind === "video" ? "Video" : "Photo"} for the donor</DialogTitle>
          <DialogDescription>The donor sees this, with its caption, in their account.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="grid place-items-center overflow-hidden rounded-input bg-black">
            {media.kind === "video" ? (
              <video src={media.url} controls playsInline preload="metadata" className="max-h-[60dvh] w-full" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={media.url}
                alt={media.caption ?? "Photo shared with the donor"}
                width={media.widthPx ?? undefined}
                height={media.heightPx ?? undefined}
                referrerPolicy="no-referrer"
                className="max-h-[60dvh] w-auto max-w-full object-contain"
              />
            )}
          </div>
          {canWrite ? (
            <Field label="Caption" optional className="mt-4" hint="A short line the donor reads under the photo or video.">
              {(control) => <Input {...control} value={caption} maxLength={CAPTION_MAX} onChange={(event) => setCaption(event.target.value)} />}
            </Field>
          ) : media.caption ? (
            <p className="mt-4 text-sm">{media.caption}</p>
          ) : null}
        </DialogBody>
        {canWrite ? (
          <DialogFooter>
            {onDelete && (
              <Button variant="danger-ghost" className="me-auto" onClick={onDelete}>
                <Trash2 aria-hidden="true" />
                Remove
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button loading={save.isPending} disabled={!changed} onClick={() => save.mutate()}>
              Save caption
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Photos and videos staff share with this donation's donor. They appear in the donor's account
 * together with the photos of the projects the donation funds.
 */
export function DonationMediaCard({ donationId, canWrite }: { donationId: string; canWrite: boolean }) {
  const canRemove = useCan("records:remove") && canWrite;
  const queryClient = useQueryClient();
  const key = donationMediaKey(donationId);
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => fetchDonationMedia(donationId, signal), refetchInterval: REFRESH_MS });
  const inputRef = useRef<HTMLInputElement>(null);
  const [caption, setCaption] = useState("");
  const [uploads, setUploads] = useState<UploadInProgress[]>([]);
  const [dropping, setDropping] = useState(false);
  const [viewing, setViewing] = useState<DonationMedia | null>(null);
  const [deleting, setDeleting] = useState<DonationMedia | null>(null);

  const media = query.data?.data ?? [];
  const refresh = () => void queryClient.invalidateQueries({ queryKey: key });

  const upload = (files: File[]) => {
    for (const file of files) {
      const problem = validateMediaFile(file);
      if (problem) {
        toast.error(problem);
        continue;
      }
      const id = crypto.randomUUID();
      setUploads((list) => [...list, { id, name: file.name, percent: 0 }]);
      const setPercent = (percent: number) => setUploads((list) => list.map((u) => (u.id === id ? { ...u, percent } : u)));
      uploadDonationMedia(donationId, file, caption, setPercent)
        .then(() => toast.success(`${file.name} is now shared with the donor`))
        .catch((error: unknown) => toast.error(error instanceof Error ? error.message : `${file.name} could not be uploaded`))
        .finally(() => {
          setUploads((list) => list.filter((u) => u.id !== id));
          refresh();
        });
    }
    setCaption("");
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDropping(false);
    upload([...event.dataTransfer.files]);
  };

  const remove = useMutation({
    mutationFn: (item: DonationMedia) => deleteDonationMedia(donationId, item.id),
    onSuccess: () => {
      toast.success("Removed. The donor no longer sees it.");
      setDeleting(null);
      setViewing(null);
      refresh();
    },
    onError: (error) => toastProblem(error, "Couldn't remove it"),
  });

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Photos and videos for the donor</CardTitle>
          <CardDescription>
            Shown to this donation&apos;s donor in their account, next to the photos of the projects it funds.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {query.data ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            {query.data.donorHasAccount ? (
              <>
                <Eye className="size-4 shrink-0" aria-hidden="true" />
                The donor has an account and can see these now.
              </>
            ) : (
              <>
                <EyeOff className="size-4 shrink-0" aria-hidden="true" />
                The donor has not created an account yet. They will see these when they do.
              </>
            )}
          </p>
        ) : null}

        {canWrite ? (
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={onDrop}
            className={cn(
              "flex flex-col gap-3 rounded-input border border-dashed border-border p-4 transition-colors",
              dropping && "border-primary bg-primary/10",
            )}
          >
            <Field label="Caption for the next upload" optional>
              {(control) => (
                <Input
                  {...control}
                  value={caption}
                  maxLength={CAPTION_MAX}
                  onChange={(event) => setCaption(event.target.value)}
                  placeholder="e.g. The well on its first day"
                />
              )}
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" onClick={() => inputRef.current?.click()}>
                <Upload aria-hidden="true" />
                Choose photos or videos
              </Button>
              <p className="text-xs text-muted">Or drop them here. Photos: JPEG, PNG or WebP, up to 10 MB. Videos: MP4 or WebM, up to 100 MB.</p>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept={MEDIA_ACCEPT}
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-label="Choose photos or videos to share with the donor"
              onChange={(event) => {
                upload([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
            {uploads.length > 0 ? (
              <ul className="flex flex-col gap-2" aria-label="Uploads in progress">
                {uploads.map((item) => (
                  <li key={item.id}>
                    <div className="flex justify-between gap-3 text-xs">
                      <span className="truncate">{item.name}</span>
                      <span className="tabular text-muted">{item.percent < 100 ? `${item.percent}%` : "Checking…"}</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`Uploading ${item.name}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={item.percent}
                      className="mt-1 h-1.5 overflow-hidden rounded-full bg-border"
                    >
                      <span className="block h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${item.percent}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {query.isPending ? (
          <SkeletonGroup label="photos and videos" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="aspect-[4/3] w-full rounded-input" />
            ))}
          </SkeletonGroup>
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : media.length === 0 ? (
          <EmptyState
            icon={Images}
            title="Nothing shared yet"
            description={canWrite ? "Upload a photo or video to show the donor what their donation is doing." : "Nothing has been shared with the donor for this donation."}
            className="py-8"
          />
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {media.map((item) => (
              <li key={item.id}>
                <Tile media={item} onOpen={() => setViewing(item)} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {viewing ? (
        <MediaDialog
          key={viewing.id}
          donationId={donationId}
          media={viewing}
          canWrite={canWrite}
          onClose={() => setViewing(null)}
          onDelete={canRemove ? () => setDeleting(viewing) : undefined}
        />
      ) : null}
      {canRemove && (
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(open) => !open && setDeleting(null)}
          title={`Remove this ${deleting?.kind === "video" ? "video" : "photo"}?`}
          description="The donor will no longer see it. The file is deleted and cannot be brought back."
          confirmLabel="Remove"
          destructive
          loading={remove.isPending}
          onConfirm={() => deleting && remove.mutate(deleting)}
        />
      )}
    </Card>
  );
}
