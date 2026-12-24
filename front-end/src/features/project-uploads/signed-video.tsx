"use client";

import { useState, type ComponentProps } from "react";

/** A new signed link for the same file must not restart playback. The parent keys by file. */
export function SignedVideo({ src, poster, ...props }: ComponentProps<"video">) {
  const [playing, setPlaying] = useState({ src, poster, failed: false });
  if (playing.failed && src !== playing.src) setPlaying({ src, poster, failed: false });
  return (
    <video
      {...props}
      src={playing.src}
      poster={playing.poster}
      onError={() => setPlaying({ ...playing, failed: true })}
    />
  );
}
