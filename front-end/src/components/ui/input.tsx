"use client";

import { useRef, type ComponentProps } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const fieldControlClass =
  "w-full min-w-0 rounded-input border border-border bg-surface px-3 text-sm text-fg shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-muted-fg/80 hover:border-[color-mix(in_oklab,var(--text-muted)_45%,var(--border))] focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70 aria-invalid:border-danger aria-invalid:focus-visible:ring-[color-mix(in_oklab,var(--danger)_30%,transparent)]";

export function Input({ className, type = "text", ...props }: ComponentProps<"input">) {
  return <input type={type} className={cn(fieldControlClass, "h-9", className)} {...props} />;
}

export function NumberInput({ className, ...props }: ComponentProps<"input">) {
  return (
    <Input
      {...props}
      type="number"
      className={cn(
        "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        className,
      )}
    />
  );
}

export function SearchInput({
  value,
  onChange,
  className,
  ...props
}: Omit<ComponentProps<"input">, "onChange"> & {
  onChange: (query: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <Input
        {...props}
        ref={field}
        role="searchbox"
        inputMode="search"
        value={value}
        className={cn("pe-10", className)}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          className="absolute end-0 top-0 grid h-full w-9 place-items-center rounded-input text-muted-fg hover:text-primary-text"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            field.current?.focus();
          }}
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </>
  );
}
