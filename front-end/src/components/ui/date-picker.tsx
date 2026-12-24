"use client";

import { lazy, Suspense, useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { displayDay, parseDay } from "./date-text";
import { FieldError } from "./form";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

const Calendar = lazy(() => import("./calendar").then((module) => ({ default: module.Calendar })));

type Props = Omit<ComponentProps<"input">, "value" | "min" | "max" | "onChange"> & {
  value?: string | null;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
};

export function DatePicker({
  value,
  min,
  max,
  onChange,
  onBlur,
  required,
  disabled,
  className,
  ref,
  ...props
}: Props) {
  const current = value ?? "";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ text: string; source: string }>();
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  if (draft && draft.source !== current) setDraft(undefined);
  const text = draft?.text ?? displayDay(current);
  function errorFor(iso: string | null) {
    if (!iso) return "Enter a valid date (DD/MM/YYYY).";
    if (min && iso < min) return "Choose " + displayDay(min) + " or later.";
    if (max && iso > max) return "Choose " + displayDay(max) + " or earlier.";
  }
  const error = draft && text ? errorFor(parseDay(text)) : undefined;

  // Optional fields and noValidate forms must never save the old value under an invalid draft.
  useEffect(() => {
    const node = input.current;
    const form = node?.form;
    if (!node || !form || !error || disabled) return;
    function block(event: Event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      node?.focus();
    }
    form.addEventListener("submit", block, true);
    return () => form.removeEventListener("submit", block, true);
  }, [error, disabled]);

  function type(next: string) {
    const iso = parseDay(next);
    if (!next || (iso && !errorFor(iso))) {
      // Padding a single digit during an edit moves the caret past the year.
      setDraft(iso ? { text: next, source: iso } : undefined);
      onChange(iso ?? "");
    } else {
      // Required wizard fields also run RHF trigger() before advancing a step.
      setDraft({ text: next, source: required ? "" : current });
      if (required && current) onChange("");
    }
  }
  return (
    <div className="min-w-0">
      <div className="relative">
        <Input
          {...props}
          ref={(node) => {
            input.current = node;
            if (typeof ref === "function") ref(node);
            else if (ref) ref.current = node;
          }}
          disabled={disabled}
          aria-required={required}
          placeholder="DD/MM/YYYY"
          autoComplete="off"
          aria-invalid={!!error || props["aria-invalid"]}
          aria-describedby={error ? errorId : props["aria-describedby"]}
          value={text}
          onChange={(event) => type(event.target.value)}
          onBlur={(event) => {
            if (!error) setDraft(undefined);
            onBlur?.(event);
          }}
          className={cn("tabular-nums pe-10", className)}
        />
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Open calendar"
              disabled={disabled}
              className="absolute inset-y-0 end-0 grid aspect-square place-items-center rounded-input text-muted-fg hover:text-primary-text"
            >
              <CalendarDays aria-hidden className="size-4" />
            </button>
          </PopoverTrigger>
          {open && (
            <PopoverContent
              collisionPadding={8}
              aria-label="Calendar"
              className="max-h-[var(--radix-popover-content-available-height)] w-[21rem] max-w-[calc(100vw-1rem)] overflow-auto p-2"
            >
              <Suspense fallback={<p role="status">Loading calendar…</p>}>
                <Calendar
                  value={current}
                  min={min}
                  max={max}
                  required={required}
                  choose={(next) => {
                    setDraft(undefined);
                    onChange(next);
                    setOpen(false);
                  }}
                />
              </Suspense>
            </PopoverContent>
          )}
        </Popover>
      </div>
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}
