"use client";

import { SignedVideo } from "@/features/project-uploads/signed-video";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import type { DonorMediaItem } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** What a photo or video is, in words: used as its name for screen readers and in the viewer. */
function describe(item: DonorMediaItem): string {
  const kind = item.kind === "video" ? "Video" : "Photo";
  if (item.caption) return item.caption;
  if (item.source === "project" && item.projectTitle) return `${item.stageLabel ? `${item.stageLabel}: ` : ""}${item.projectTitle}`;
  return kind;
}

function origin(item: DonorMediaItem): string {
  return item.source === "project" && item.projectTitle
    ? `${item.stageLabel ? `${item.stageLabel} · ` : ""}${item.projectTitle}`
    : "Shared with you for this donation";
}

/**
 * The photos and videos of one donation. Thumbnails open a viewer with Previous / Next (also the
 * arrow keys); videos play there with the browser's own controls. Links to the files are signed
 * and short-lived, so they are loaded straight from storage and never cached by the page.
 */
export function MediaGallery({ items }: { items: DonorMediaItem[] }) {
  const [index, setIndex] = useState<number | null>(null);
  const current = index === null ? null : (items[index] ?? null);
  const step = (by: number) => setIndex((i) => (i === null ? i : (i + by + items.length) % items.length));

  return (
    <>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((item, i) => (
          <li key={`${item.source}-${item.id}`}>
            <button
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Open ${item.kind === "video" ? "video" : "photo"}: ${describe(item)}`}
              className="group relative block aspect-[4/3] w-full overflow-hidden rounded-input border border-border bg-muted"
            >
              {item.thumbUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={item.thumbUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              ) : null}
              {item.kind === "video" && (
                <span className="absolute inset-0 grid place-items-center bg-black/30">
                  <span className="inline-flex size-12 items-center justify-center rounded-full bg-black/60 text-white">
                    <Play className="size-6 translate-x-0.5" aria-hidden="true" />
                  </span>
                </span>
              )}
              <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pt-6 pb-1.5 text-start text-xs font-medium text-white">
                {item.kind === "video" ? "Video · " : ""}
                {describe(item)}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <Dialog open={current !== null} onOpenChange={(open) => !open && setIndex(null)}>
        <DialogContent
          size="xl"
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") step(-1);
            if (event.key === "ArrowRight") step(1);
          }}
        >
          {current ? (
            <>
              <DialogHeader>
                <DialogTitle>{describe(current)}</DialogTitle>
                <DialogDescription>
                  {origin(current)}
                  {items.length > 1 && index !== null ? ` · ${index + 1} of ${items.length}` : ""}
                </DialogDescription>
              </DialogHeader>
              <DialogBody>
                <div className="grid place-items-center overflow-hidden rounded-input bg-black">
                  {current.kind === "video" ? (
                    // Field videos have no caption track; the title above says what the video shows.
                    <SignedVideo
                      key={current.source + current.id}
                      src={current.url}
                      poster={current.thumbUrl ?? undefined}
                      controls
                      playsInline
                      preload="metadata"
                      controlsList="nodownload"
                      className="max-h-[70dvh] w-full"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={current.id}
                      src={current.url}
                      alt={describe(current)}
                      width={current.widthPx ?? undefined}
                      height={current.heightPx ?? undefined}
                      referrerPolicy="no-referrer"
                      className="max-h-[70dvh] w-auto max-w-full object-contain"
                    />
                  )}
                </div>
                {items.length > 1 ? (
                  <div className="mt-4 flex items-center justify-between gap-2">
                    <Button variant="secondary" size="sm" onClick={() => step(-1)}>
                      <ChevronLeft aria-hidden="true" />
                      Previous
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => step(1)}>
                      Next
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  </div>
                ) : null}
              </DialogBody>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
