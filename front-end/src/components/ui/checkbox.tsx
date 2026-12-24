"use client";

import type { ComponentProps } from "react";
import { Checkbox as Radix } from "radix-ui";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export function Checkbox({ className, ...props }: ComponentProps<typeof Radix.Root>) {
  return (
    <Radix.Root
      className={cn(
        "group grid size-6 shrink-0 place-items-center rounded-input disabled:opacity-60",
        className,
      )}
      {...props}
    >
      <span className="grid size-5 place-items-center rounded border border-muted-fg bg-surface group-data-[state=checked]:border-primary group-data-[state=checked]:bg-primary-solid">
        <Radix.Indicator>
          <Check aria-hidden className="size-4 text-primary-solid-fg" />
        </Radix.Indicator>
      </span>
    </Radix.Root>
  );
}
