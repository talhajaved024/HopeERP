import { SignedVideo } from "@/features/project-uploads/signed-video";
import { ImageIcon, Play } from "lucide-react";
import type { UploadInReview } from "@hope/shared";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

type Media = Pick<UploadInReview, "url" | "thumbUrl" | "kind">;

export function duration(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

export function MediaFrame({ item, title }: { item: Media; title: string }) {
  if (!item.url) return null;
  return item.kind === "video" ? (
    <SignedVideo controls playsInline preload="metadata" poster={item.thumbUrl ?? undefined}
      src={item.url} aria-label={title} className="max-h-[55dvh] w-full rounded-input bg-black" />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- private signed photo
    <img src={item.url} alt={title} className="max-h-[55dvh] w-full object-contain" />
  );
}

export function UploadPreview({ item }: { item: UploadInReview }) {
  const video = item.kind === "video";
  const title = item.caption || (video ? "Video" : "Photo");
  const Icon = video ? Play : ImageIcon;
  if (!item.url || !item.thumbUrl) return (
    <div className="grid size-20 place-items-center rounded-input bg-muted"><Icon aria-label={video ? "Video" : "Photo"} /></div>
  );
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="relative size-20 overflow-hidden rounded-input" aria-label={`Open ${video ? "video" : "photo"} · ${title}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- private signed thumbnail */}
          <img src={item.thumbUrl} loading="lazy" alt="" className="size-full object-cover" />
          {video && <Play aria-hidden className="absolute inset-0 m-auto size-9 rounded-full bg-surface/90 p-2" />}
        </button>
      </DialogTrigger>
      <DialogContent size="lg" aria-describedby={undefined}>
        <DialogHeader><DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle></DialogHeader>
        <DialogBody>
          <MediaFrame item={item} title={title} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
