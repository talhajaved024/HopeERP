"use client";

import type { ComponentProps } from "react";
import { Switch as Radix } from "radix-ui";
import { cn } from "@/lib/utils";

export function Switch({ className, ...props }: ComponentProps<typeof Radix.Root>) {
  return (
    <Radix.Root
      {...props}
      className={cn(
        "flex h-6 w-11 shrink-0 items-center rounded-full bg-muted-fg p-0.5 transition-colors disabled:opacity-60 data-[state=checked]:bg-primary-solid",
        className,
      )}
    >
      <Radix.Thumb className="size-5 rounded-full bg-primary-solid-fg shadow-xs transition-transform data-[state=checked]:translate-x-5" />
    </Radix.Root>
  );
}
