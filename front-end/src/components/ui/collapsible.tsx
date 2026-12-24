"use client";

import type { ReactNode } from "react";
import { Collapsible as Radix } from "radix-ui";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function Collapsible({
  children,
  label,
  className,
  triggerClassName,
}: {
  children: ReactNode;
  label: ReactNode;
  className?: string;
  triggerClassName?: string;
}) {
  return (
    <Radix.Root className={className}>
      <Radix.Trigger
        type="button"
        className={cn("group flex min-h-8 items-center gap-1 text-start", triggerClassName)}
      >
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90"
        />
        {label}
      </Radix.Trigger>
      <Radix.Content>{children}</Radix.Content>
    </Radix.Root>
  );
}
