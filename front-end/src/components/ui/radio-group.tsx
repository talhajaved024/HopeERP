"use client";

import type { ComponentProps } from "react";
import { RadioGroup as Radix } from "radix-ui";
import { cn } from "@/lib/utils";

export const RadioGroup = Radix.Root;

export function Radio({ className, ...props }: ComponentProps<typeof Radix.Item>) {
  return (
    <Radix.Item
      {...props}
      className={cn(
        "group grid size-6 shrink-0 place-items-center rounded-full disabled:opacity-60",
        className,
      )}
    >
      <span className="grid size-5 place-items-center rounded-full border border-muted-fg bg-surface group-data-[state=checked]:border-primary">
        <Radix.Indicator className="size-3 rounded-full bg-primary-solid" />
      </span>
    </Radix.Item>
  );
}
