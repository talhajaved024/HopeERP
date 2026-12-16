import type { ComponentProps } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { fieldControlClass } from "@/components/ui/input";

/**
 * Native <select>, themed. Chosen over Radix Select on purpose: it needs no injected
 * <style> element (CSP), works with React Hook Form's `register`, and gives the platform
 * picker on touch devices.
 */
export function Select({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <span className="relative block">
      <select className={cn(fieldControlClass, "h-9 appearance-none pe-9", className)} {...props}>
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-fg"
      />
    </span>
  );
}
