import { ImageIcon, Play } from "lucide-react";
import type { UploadInReview } from "@hope/shared";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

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
          {video ? (
            <video controls playsInline preload="metadata" poster={item.thumbUrl} src={item.url} aria-label={title} className="max-h-[65dvh] w-full" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- private signed photo
            <img src={item.url} alt={title} className="max-h-[65dvh] w-full object-contain" />
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
