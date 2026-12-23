"use client";

import { useCan } from "@/components/shell/session-context";

import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Images, Trash2, Play } from "lucide-react";
import type { ProjectImage, ProjectVideo } from "@hope/shared";
import { useLookups } from "@/components/shell/lookups-context";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { bffDelete, bffGet, bffPatch } from "@/lib/bff-client";
import { MediaFrame, duration } from "@/features/project-uploads/preview";
import { ProjectUploads } from "./project-uploads";
import { VideoCaption } from "./video-caption";
import { deleteProjectImage, fetchProjectImages, projectKeys, projectPaths, updateProjectImage } from "@/features/projects/api";

/** Signed image URLs live five minutes; refresh the listing before they lapse. */
const REFRESH_MS = 4 * 60_000;

type Asset = ProjectImage | ProjectVideo;

function useProjectImages(projectId: string) {
  return useQuery({
    queryKey: projectKeys.images(projectId),
    queryFn: ({ signal }) => fetchProjectImages(projectId, signal),
    refetchInterval: REFRESH_MS,
  });
}

/** Signed storage URLs cannot go through next/image (they change every listing); the stored variants are already sized. */
function Photo({ image, variant, className }: { image: ProjectImage; variant: keyof ProjectImage["urls"]; className?: string }) {
  const stageLabel = useLookups().statusLabel(image.stage, "image_stage");
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image.urls[variant]}
      alt={image.caption ?? `${stageLabel} photo`}
      width={image.widthPx ?? undefined}
      height={image.heightPx ?? undefined}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      className={className}
    />
  );
}

/** Before/after comparison: the slider uncovers the "before" photo over the "after" one. */
function CompareSlider({ before, after }: { before: ProjectImage; after: ProjectImage }) {
  const id = useId();
  const [percent, setPercent] = useState(50);
  return (
    <div>
      <div className="relative aspect-[3/2] w-full overflow-hidden rounded-input border border-border bg-muted">
        <Photo image={after} variant="medium" className="absolute inset-0 size-full object-cover" />
        {/* Same box as the "after" photo, clipped from the right, so the two stay aligned. */}
        <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}>
          <Photo image={before} variant="medium" className="absolute inset-0 size-full object-cover" />
        </div>
        <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-surface" style={{ left: `${percent}%` }} />
        <span className="absolute start-2 top-2 rounded bg-overlay px-1.5 py-0.5 text-xs font-medium text-white">Before</span>
        <span className="absolute end-2 top-2 rounded bg-overlay px-1.5 py-0.5 text-xs font-medium text-white">After</span>
      </div>
      <label htmlFor={id} className="sr-only">
        Reveal the before photo
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        value={percent}
        onChange={(event) => setPercent(Number(event.target.value))}
        className="mt-2 w-full accent-primary"
      />
    </div>
  );
}

const isVideo = (item: Asset): item is ProjectVideo => "posterUrl" in item;

export function GalleryCard({ projectId, canWrite }: { projectId: string; canWrite: boolean }) {
  const canRemove = useCan("records:remove") && canWrite;
  const client = useQueryClient();
  const photos = useProjectImages(projectId);
  const videos = useQuery({
    queryKey: projectKeys.videos(projectId),
    queryFn: ({ signal }) => bffGet<{ data: ProjectVideo[] }>(projectPaths.videos(projectId), signal),
    refetchInterval: 50 * 60_000,
  });
  const { statuses, statusLabel } = useLookups();
  const images = photos.data?.data ?? [];
  const films = videos.data?.data ?? [];
  const firstBefore = images.find(item => item.stage === "before");
  const firstAfter = images.find(item => item.stage === "after");
  const [opened, setOpened] = useState<string>();
  const [deleting, setDeleting] = useState<Asset>();
  const viewing = [...images, ...films].find(item => item.id === opened);
  function refresh() {
    for (const queryKey of [projectKeys.images(projectId), projectKeys.videos(projectId), projectKeys.report(projectId)])
      void client.invalidateQueries({ queryKey });
  }
  const videoPath = (id: string) => projectPaths.videos(projectId) + "/" + id;
  const reorder = (item: Asset, sortOrder: number) => isVideo(item)
    ? bffPatch<ProjectVideo>(videoPath(item.id), { sortOrder })
    : updateProjectImage(projectId, item.id, { sortOrder });

  const move = useMutation({
    mutationFn: async ({ item, neighbour }: { item: Asset; neighbour: Asset }) => {
      await reorder(item, neighbour.sortOrder);
      await reorder(neighbour, item.sortOrder);
    },
    onError: error => toastProblem(error, "Couldn’t reorder the files"),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (item: Asset) => isVideo(item) ? bffDelete(videoPath(item.id)) : deleteProjectImage(projectId, item.id),
    onSuccess: (_, item) => {
      toast.success(isVideo(item) ? "Video removed" : "Photo removed");
      setDeleting(undefined);
    },
    onError: error => toastProblem(error),
    onSettled: refresh,
  });

  function tiles(group: Asset[], label: string) {
    return group.map((item, index) => {
      const kind = isVideo(item) ? "video" : "photo";
      return (
        <li key={item.id} className="overflow-hidden rounded-input border border-border bg-surface">
          <button type="button" onClick={() => setOpened(item.id)} className="relative block w-full"
            aria-label={`View ${item.caption || label + " " + kind + " " + (index + 1)}${isVideo(item) ? " · " + duration(item.durationSeconds) : ""}`}>
            {isVideo(item) ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- short-lived poster URL */}
                <img alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" src={item.posterUrl} />
                <span className="absolute bottom-1 end-1 flex items-center gap-1 rounded bg-black/80 px-1 py-0.5 text-xs text-white tabular-nums">
                  <Play aria-hidden className="size-3" />{duration(item.durationSeconds)}
                </span>
              </>
            ) : <Photo image={item} variant="thumb" className="aspect-[4/3] w-full object-cover" />}
          </button>
          {canWrite && (
            <div className="flex flex-wrap items-center justify-between p-1">
              <Button variant="ghost" size="icon-sm" aria-label="Move earlier" disabled={!index || move.isPending}
                onClick={() => move.mutate({ item, neighbour: group[index - 1]! })}><ChevronLeft aria-hidden /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Move later" disabled={index === group.length - 1 || move.isPending}
                onClick={() => move.mutate({ item, neighbour: group[index + 1]! })}><ChevronRight aria-hidden /></Button>
              {canRemove && <Button variant="ghost" size="icon-sm" aria-label={"Remove " + kind}
                onClick={() => setDeleting(item)}><Trash2 aria-hidden /></Button>}
            </div>
          )}
        </li>
      );
    });
  }
  const kind = deleting && isVideo(deleting) ? "video" : "photo";
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Photos and videos</CardTitle>
          <CardDescription>Before, during and after the work. Only approved photos and videos appear in the gallery.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <ProjectUploads id={projectId} canWrite={canWrite} needsAfter={photos.isSuccess && !firstAfter} />
        {photos.isError && <QueryError error={photos.error} onRetry={photos.refetch} />}
        {videos.isError && <QueryError error={videos.error} onRetry={videos.refetch} />}
        {(photos.isPending || videos.isPending) && <SkeletonGroup label="gallery"><Skeleton className="h-28" /></SkeletonGroup>}
        {photos.isSuccess && videos.isSuccess && !images.length && !films.length && (
          <EmptyState icon={Images} title="No approved photos or videos yet" description="Completion reports need an approved After photo." />
        )}
        {firstBefore && firstAfter && (
          <section aria-label="Before and after comparison">
            <h3 className="mb-2 text-sm font-semibold">Before and after</h3>
            <CompareSlider before={firstBefore} after={firstAfter} />
          </section>
        )}
        {statuses("image_stage").map(({ code, label }) => {
          const pictures = images.filter(item => item.stage === code);
          const clips = films.filter(item => item.stage === code);
          const count = pictures.length + clips.length;
          return count ? (
            <section key={code} aria-label={label + " photos and videos"}>
              <h3 className="mb-2 text-sm font-semibold">{label} · {count}</h3>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {tiles(pictures, label)}
                {tiles(clips, label)}
              </ul>
            </section>
          ) : null;
        })}
      </CardContent>
      {viewing && (
        <Dialog open onOpenChange={() => setOpened(undefined)}>
          <DialogContent size="lg">
            <DialogHeader>
              <DialogTitle>{statusLabel(viewing.stage, "image_stage")} {isVideo(viewing) ? "video" : "photo"}</DialogTitle>
              <DialogDescription className="whitespace-pre-wrap [overflow-wrap:anywhere]">{viewing.caption || "No caption"}</DialogDescription>
            </DialogHeader>
            <DialogBody className="pb-6">
              {isVideo(viewing) ? (
                <>
                  <MediaFrame item={{ url: viewing.url, thumbUrl: viewing.posterUrl, kind: "video" }} title={viewing.caption || "Video"} />
                  {canWrite && <VideoCaption video={viewing} />}
                </>
              ) : <Photo image={viewing} variant="medium" className="max-h-[68dvh] w-full rounded-input object-contain" />}
            </DialogBody>
          </DialogContent>
        </Dialog>
      )}
      {canRemove && (
        <ConfirmDialog open={!!deleting} onOpenChange={() => setDeleting(undefined)} title={`Remove this ${kind}?`}
          description={`The ${kind} is deleted from the project. This cannot be undone.`} confirmLabel="Remove"
          destructive loading={remove.isPending} onConfirm={() => deleting && remove.mutate(deleting)} />
      )}
    </Card>
  );
}
