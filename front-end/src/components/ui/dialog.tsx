"use client";

import type { ComponentProps, ReactNode } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogOverlay({ className, ...props }: ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      className={cn("fixed inset-0 z-50 animate-fade-in bg-overlay backdrop-blur-[2px]", className)}
      {...props}
    />
  );
}

const SIZES = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
  /** Photo and video viewer. */
  xl: "max-w-4xl",
} as const;

interface DialogContentProps extends ComponentProps<typeof DialogPrimitive.Content> {
  size?: keyof typeof SIZES;
  hideClose?: boolean;
  overlayClassName?: string;
}

export function DialogContent({
  className,
  children,
  size = "md",
  hideClose = false,
  overlayClassName,
  ...props
}: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogOverlay className={overlayClassName} />
      <div className="pointer-events-none fixed inset-0 z-50 grid place-items-end overflow-y-auto p-0 sm:place-items-center sm:p-6">
        <DialogPrimitive.Content
          className={cn(
            "pointer-events-auto relative flex max-h-[92dvh] w-full animate-pop-in flex-col rounded-t-dialog border border-border bg-surface text-fg shadow-soft outline-none sm:rounded-dialog",
            SIZES[size],
            className,
          )}
          {...props}
        >
          {children}
          {hideClose ? null : (
            <DialogPrimitive.Close
              className="absolute end-3 top-3 inline-flex size-8 items-center justify-center rounded-input text-muted transition-colors hover:bg-muted hover:text-fg"
              aria-label="Close"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </div>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-1 px-5 pt-5 pe-12 pb-2", className)} {...props} />;
}

export function DialogBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-3", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col-reverse gap-2 border-t border-border px-5 py-3 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title className={cn("font-display text-base leading-6 font-semibold text-heading", className)} {...props} />
  );
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("text-sm text-muted", className)} {...props} />;
}

/** Visually hidden title/description for dialogs whose heading is implicit. */
export function DialogSrOnly({ title, description }: { title: ReactNode; description?: ReactNode }) {
  return (
    <>
      <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
      {description ? (
        <DialogPrimitive.Description className="sr-only">{description}</DialogPrimitive.Description>
      ) : null}
    </>
  );
}
