import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs leading-5 font-medium whitespace-nowrap [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        neutral: "tone-neutral tone-soft",
        success: "tone-success tone-soft",
        // The default soft tone gives amber labels only 4.44:1 on the light surface.
        warning: "tone-warning tone-soft text-[color:color-mix(in_oklab,var(--tone)_50%,var(--text))]",
        info: "tone-info tone-soft",
        danger: "tone-danger tone-soft",
        primary: "tone-primary tone-soft",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export function Badge({ className, tone, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
