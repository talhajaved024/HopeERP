"use client";

import { useState } from "react";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

const SIZES = { sm: "size-8 text-xs", md: "size-10 text-sm", lg: "size-16 text-lg" } as const;

/**
 * A staff member's profile picture, or their initials when there is none (or the short-lived
 * signed URL has expired). Decorative: the name is always shown or announced next to it.
 */
export function UserAvatar({
  name,
  url,
  size = "sm",
  className,
}: {
  name: string;
  url: string | null | undefined;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = !!url && failed !== url;
  return (
    <span
      aria-hidden="true"
      data-initials={showImage ? undefined : initials(name)}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-sidebar font-semibold text-sidebar-fg before:content-[attr(data-initials)]",
        SIZES[size],
        className,
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed URL to private storage, not an optimisable asset
        <img src={url} alt="" className="size-full object-cover" onError={() => setFailed(url)} />
      ) : null}
    </span>
  );
}
