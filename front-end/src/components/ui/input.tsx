import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const fieldControlClass =
  "w-full min-w-0 rounded-input border border-border bg-surface px-3 text-sm text-fg shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-muted-fg/80 hover:border-[color-mix(in_oklab,var(--text-muted)_45%,var(--border))] focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70 aria-invalid:border-danger aria-invalid:focus-visible:ring-[color-mix(in_oklab,var(--danger)_30%,transparent)]";

export function Input({ className, type = "text", ...props }: ComponentProps<"input">) {
  return <input type={type} className={cn(fieldControlClass, "h-9", className)} {...props} />;
}
