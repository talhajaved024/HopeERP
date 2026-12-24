"use client";

import type { ComponentProps } from "react";
import { Progress as Radix } from "radix-ui";
import { cn } from "@/lib/utils";

export function Progress({ className, value, max = 100, ...props }: ComponentProps<typeof Radix.Root>) {
  return (
    <Radix.Root
      {...props}
      max={max}
      value={value}
      className={cn("h-2 overflow-hidden rounded-full bg-border", className)}
    >
      <Radix.Indicator
        className="h-full rounded-full bg-primary-solid transition-transform"
        style={{ transform: "translateX(" + (((value ?? 0) * 100) / max - 100) + "%)" }}
      />
    </Radix.Root>
  );
}
