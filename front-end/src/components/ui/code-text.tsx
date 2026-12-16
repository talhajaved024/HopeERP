import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Mono text for record codes (DN-…, HP-…, RCPT-…) and bank references. */
export function CodeText({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn("font-mono text-[0.8125rem] tracking-tight whitespace-nowrap text-fg", className)}
      {...props}
    />
  );
}
