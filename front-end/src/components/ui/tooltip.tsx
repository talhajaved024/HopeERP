"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;
export const TooltipRoot = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          "z-[60] max-w-64 animate-fade-in rounded-md bg-sidebar px-2.5 py-1.5 text-xs font-medium text-sidebar-fg shadow-soft",
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}

/** Convenience wrapper: `<Tooltip label="Edit"><button/></Tooltip>`. */
export function Tooltip({
  label,
  children,
  side,
}: {
  label: ReactNode;
  children: ReactNode;
  side?: ComponentProps<typeof TooltipPrimitive.Content>["side"];
}) {
  return (
    <TooltipRoot>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </TooltipRoot>
  );
}

/** Explanation or full text that also opens on tap and keyboard focus. */
export function TextTooltip({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider delayDuration={250}>
      <TooltipRoot open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          type="button"
          className={cn("min-h-6 min-w-6 text-start", className)}
          onClick={() => setOpen(true)}
        >
          {children}
        </TooltipTrigger>
        <TooltipContent className="[overflow-wrap:anywhere]">{label}</TooltipContent>
      </TooltipRoot>
    </TooltipProvider>
  );
}
