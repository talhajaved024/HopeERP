"use client";

import { useCan } from "@/components/shell/session-context";

import { useId, useRef, useState, type DragEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ImagePlus, Images, Trash2, Upload } from "lucide-react";
import type { ImageStage, ProjectImage } from "@hope/shared";
import { useLookups } from "@/components/shell/lookups-context";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { cn } from "@/lib/utils";
import { deleteProjectImage, fetchProjectImages, projectKeys, updateProjectImage } from "@/features/projects/api";
import { IMAGE_ACCEPT, uploadProjectImage, validateImageFile } from "@/features/projects/image-upload";

/** Signed image URLs live five minutes; refresh the listing before they lapse. */
const REFRESH_MS = 4 * 60_000;

type ImageList = { data: ProjectImage[] };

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

/** Project photos: upload, order within a stage, compare before/after (docs/01-frontend.md §4). */
export function GalleryCard({ projectId, canWrite }: { projectId: string; canWrite: boolean }) {
  const canRemove = useCan("records:remove") && canWrite;
  const queryClient = useQueryClient();
  const key = projectKeys.images(projectId);
  const query = useProjectImages(projectId);
  const inputRef = useRef<HTMLInputElement>(null);
  // Stages, their names and order come from the database (app.status_labels, kind image_stage).
  const stages = useLookups().statuses("image_stage");
  const stageCodes = stages.map((s) => s.code as ImageStage);
  const stageLabel = (code: string) => stages.find((s) => s.code === code)?.label ?? code;
  const [stage, setStage] = useState<ImageStage>("after");
  const [uploading, setUploading] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [viewing, setViewing] = useState<ProjectImage | null>(null);
  const [deleting, setDeleting] = useState<ProjectImage | null>(null);

  const images = query.data?.data ?? [];
  const byStage = (s: ImageStage) => images.filter((image) => image.stage === s);
  const firstBefore = byStage("before")[0];
  const firstAfter = byStage("after")[0];
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: projectKeys.report(projectId) });
  };

  const upload = (files: File[]) => {
    for (const file of files) {
      const problem = validateImageFile(file);
      if (problem) {
        toast.error(problem);
        continue;
      }
      setUploading((n) => n + 1);
      toast.promise(
        uploadProjectImage(projectId, stage, file).finally(() => {
          setUploading((n) => n - 1);
          refresh();
        }),
        {
          loading: `Uploading ${file.name}…`,
          success: `${file.name} added to ${stageLabel(stage)}`,
          error: (error: unknown) => (error instanceof Error ? error.message : `${file.name} could not be uploaded`),
        },
      );
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDropping(false);
    upload([...event.dataTransfer.files]);
  };

  // Reorder = swap positions with the neighbour. Optimistic, rolled back if the API refuses.
  const move = useMutation({
    mutationFn: async ({ image, neighbour }: { image: ProjectImage; neighbour: ProjectImage }) => {
      await updateProjectImage(projectId, image.id, { sortOrder: neighbour.sortOrder });
      await updateProjectImage(projectId, neighbour.id, { sortOrder: image.sortOrder });
    },
    onMutate: async ({ image, neighbour }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ImageList>(key);
      queryClient.setQueryData<ImageList>(key, (current) =>
        current
          ? {
              data: current.data
                .map((item) =>
                  item.id === image.id
                    ? { ...item, sortOrder: neighbour.sortOrder }
                    : item.id === neighbour.id
                      ? { ...item, sortOrder: image.sortOrder }
                      : item,
                )
                .sort((a, b) => stageCodes.indexOf(a.stage) - stageCodes.indexOf(b.stage) || a.sortOrder - b.sortOrder),
            }
          : current,
      );
      return { previous };
    },
    onError: (error, _variables, context) => {
      queryClient.setQueryData(key, context?.previous);
      toastProblem(error, "Couldn't reorder the photos");
    },
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (image: ProjectImage) => deleteProjectImage(projectId, image.id),
    onSuccess: () => {
      toast.success("Photo removed");
      setDeleting(null);
    },
    onError: (error) => toastProblem(error, "Couldn't remove the photo"),
    onSettled: refresh,
  });

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Photos</CardTitle>
          <CardDescription>Before, during and after the work. Location data is removed before upload.</CardDescription>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {canWrite ? (
          <div
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={onDrop}
            className={cn(
              "flex flex-wrap items-center gap-3 rounded-input border border-dashed border-border bg-muted/50 p-3 transition-colors",
              dropping && "border-primary bg-primary/10",
            )}
          >
            <Upload className="size-5 shrink-0 text-muted" aria-hidden="true" />
            <p className="min-w-40 flex-1 text-sm text-muted">Drop photos here, or choose files. JPEG, PNG or WebP.</p>
            <div className="w-32">
              <Select value={stage} onChange={(event) => setStage(event.target.value as ImageStage)} aria-label="Stage for new photos">
                {stages.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </div>
            <Button variant="secondary" loading={uploading > 0} onClick={() => inputRef.current?.click()}>
              <ImagePlus aria-hidden="true" />
              Choose files
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept={IMAGE_ACCEPT}
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-label="Choose photos to upload"
              onChange={(event) => {
                upload([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </div>
        ) : null}

        {query.isPending ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="aspect-[4/3] w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : images.length === 0 ? (
          <EmptyState icon={Images} title="No photos yet" description="Photos document the work and are needed for the completion report." />
        ) : (
          <>
            {firstBefore && firstAfter ? (
              <section aria-label="Before and after comparison">
                <h3 className="mb-2 text-sm font-semibold">Before and after</h3>
                <CompareSlider before={firstBefore} after={firstAfter} />
              </section>
            ) : null}

            {stages.map(({ code, label }) => {
              const group = byStage(code as ImageStage);
              if (group.length === 0) return null;
              return (
                <section key={code} aria-label={`${label} photos`}>
                  <h3 className="mb-2 text-sm font-semibold">
                    {label} <span className="font-normal text-muted">· {group.length}</span>
                  </h3>
                  <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                    {group.map((image, index) => (
                      <li key={image.id} className="overflow-hidden rounded-input border border-border bg-surface">
                        <button
                          type="button"
                          onClick={() => setViewing(image)}
                          className="block w-full"
                          aria-label={`View ${image.caption ?? `${label} photo ${index + 1}`}`}
                        >
                          <Photo image={image} variant="thumb" className="aspect-[4/3] w-full object-cover" />
                        </button>
                        {canWrite ? (
                          <div className="flex items-center justify-between gap-1 px-1 py-1">
                            <span className="flex">
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Move earlier"
                                disabled={index === 0 || move.isPending}
                                onClick={() => group[index - 1] && move.mutate({ image, neighbour: group[index - 1]! })}
                              >
                                <ChevronLeft className="rtl:-scale-x-100" aria-hidden="true" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Move later"
                                disabled={index === group.length - 1 || move.isPending}
                                onClick={() => group[index + 1] && move.mutate({ image, neighbour: group[index + 1]! })}
                              >
                                <ChevronRight className="rtl:-scale-x-100" aria-hidden="true" />
                              </Button>
                            </span>
                            {canRemove && (
                              <Button variant="ghost" size="icon-sm" aria-label="Remove photo" onClick={() => setDeleting(image)}>
                                <Trash2 aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </>
        )}
      </CardContent>

      <Dialog open={viewing !== null} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent size="lg">
          {viewing ? (
            <>
              <DialogHeader>
                <DialogTitle>{stageLabel(viewing.stage)} photo</DialogTitle>
                <DialogDescription>{viewing.caption ?? "No caption"}</DialogDescription>
              </DialogHeader>
              <DialogBody className="pb-6">
                <Photo image={viewing} variant="medium" className="max-h-[68dvh] w-full rounded-input object-contain" />
              </DialogBody>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {canRemove && (
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(open) => !open && setDeleting(null)}
          title="Remove this photo?"
          description="The photo is deleted from the project. This cannot be undone."
          confirmLabel="Remove"
          destructive
          loading={remove.isPending}
          onConfirm={() => deleting && remove.mutate(deleting)}
        />
      )}
    </Card>
  );
}
