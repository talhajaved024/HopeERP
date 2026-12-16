import Image from "next/image";
import { cn } from "@/lib/utils";
import logo from "@/assets/hope-club-logo.png";
import logoOnDark from "@/assets/hope-club-logo-on-dark.png";

/** Logo height per size; the width follows the logo's own proportions. */
const HEIGHTS = { sm: 36, md: 52, lg: 88 } as const;

/**
 * The HOPE Club logo, on a transparent background.
 *  - `hope-club-logo.png`: the original (dark blue + light blue), for light backgrounds.
 *  - `hope-club-logo-on-dark.png`: the same with the dark blue turned white, for dark backgrounds —
 *    the dark blue lettering would otherwise vanish on the navy sidebar.
 *  - `onDark`: always on a dark background (sidebar, sign-in backdrop). Otherwise the original is
 *    shown, swapped for the light version in the dark theme.
 *  - `compact`: logo only (collapsed sidebar); otherwise "Staff portal" (or "Donor portal", see `label`) is shown beside it.
 * Both are static, already-optimised assets served from /_next/static (cached immutably).
 */
export function Brand({
  compact = false,
  onDark = false,
  size = "sm",
  priority = false,
  label = "Staff",
  className,
}: {
  compact?: boolean;
  onDark?: boolean;
  size?: keyof typeof HEIGHTS;
  /** Load first: for the sign-in screen, where the logo is part of the first paint. */
  priority?: boolean;
  /** Which portal this is: "Staff" (default) or "Donor". */
  label?: string;
  className?: string;
}) {
  // Collapsed sidebar (72 px wide): as large as fits with a margin.
  const height = compact ? 46 : HEIGHTS[size];
  const width = Math.round((height * logo.width) / logo.height);
  const image = (src: typeof logo, imageClass?: string) => (
    <Image
      src={src}
      alt="HOPE Club"
      width={width}
      height={height}
      priority={priority}
      unoptimized
      draggable={false}
      className={cn("shrink-0 select-none", imageClass)}
    />
  );
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      {onDark ? (
        image(logoOnDark)
      ) : (
        <>
          {image(logo, "dark:hidden")}
          {image(logoOnDark, "hidden dark:block")}
        </>
      )}
      {compact ? null : (
        <span
          className={cn(
            "text-[11px] leading-tight font-semibold tracking-wider uppercase",
            onDark ? "text-sidebar-muted" : "text-muted",
          )}
        >
          {label}
          <br />
          portal
        </span>
      )}
    </span>
  );
}
