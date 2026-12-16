import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { fieldControlClass } from "@/components/ui/input";

export function Textarea({ className, rows = 3, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea rows={rows} className={cn(fieldControlClass, "min-h-16 resize-y py-1.5 leading-relaxed", className)} {...props} />
  );
}
