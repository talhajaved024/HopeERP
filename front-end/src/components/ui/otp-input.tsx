"use client";

import { Fragment, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface OtpInputProps {
  disabled?: boolean;
  autoFocus?: boolean;
  invalid?: boolean;
  onChange: (code: string) => void;
  onComplete: () => void;
}

const DIGIT_COUNT = 6;

/** Keep empty positions when editing in the middle. The parent form receives only digits. */
export function OtpInput({ disabled, autoFocus, invalid, onChange, onComplete }: OtpInputProps) {
  const [digits, setDigits] = useState<string[]>(() => Array(DIGIT_COUNT).fill(""));
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  function focus(index: number) {
    const input = inputs.current[index];
    input?.focus();
    input?.select();
  }

  function update(next: string[], target: number) {
    if (disabled) return;
    focus(target);
    if (next.every((digit, index) => digit === digits[index])) return;
    setDigits(next);
    const code = next.join("");
    onChange(code);
    // Only a user edit can submit. Renders, validation and refocusing cannot replay a code.
    if (code.length === DIGIT_COUNT) onComplete();
  }

  function fill(value: string) {
    const code = value.trim().replace(/\s/g, "");
    if (/^\d{6}$/.test(code)) update(code.split(""), DIGIT_COUNT - 1);
  }

  function change(index: number, value: string) {
    if (value.length > 1) return fill(value);
    if (value && !/^\d$/.test(value)) return;
    const next = [...digits];
    next[index] = value;
    update(next, value ? Math.min(index + 1, DIGIT_COUNT - 1) : index);
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { key } = event;
    if (key === "Backspace") {
      event.preventDefault();
      change(digits[index] ? index : Math.max(0, index - 1), "");
    } else if (/^\d$/.test(key)) {
      event.preventDefault();
      change(index, key);
    } else {
      const targets: Record<string, number> = {
        Home: 0,
        End: DIGIT_COUNT - 1,
        ArrowLeft: index - 1,
        ArrowUp: index - 1,
        ArrowRight: index + 1,
        ArrowDown: index + 1,
      };
      const target = targets[key];
      if (target === undefined) return;
      event.preventDefault();
      focus(target);
    }
  }

  return (
    <div
      role="group"
      aria-label="6-digit code"
      dir="ltr"
      className={cn(
        "mx-auto flex w-full max-w-90 items-center justify-center gap-1 sm:gap-2",
        invalid && "motion-safe:animate-[otp-shake_240ms_ease-out]",
      )}
    >
      {digits.map((digit, index) => (
        <Fragment key={index}>
          {index === 3 && <span aria-hidden="true" className="h-0.5 w-2 shrink-0 rounded-full bg-muted-fg" />}
          <Input
            ref={(node) => {
              inputs.current[index] = node;
            }}
            aria-label={`Digit ${index + 1} of 6`}
            aria-invalid={invalid || undefined}
            autoComplete={index === 0 ? "one-time-code" : "off"}
            inputMode="numeric"
            disabled={disabled}
            autoFocus={autoFocus && index === 0}
            value={digit}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => keyDown(event, index)}
            onChange={(event) => change(index, event.currentTarget.value)}
            onPaste={(event) => {
              event.preventDefault();
              fill(event.clipboardData.getData("text"));
            }}
            className="h-13 min-w-11 flex-1 px-0 text-center font-mono text-2xl font-semibold tabular-nums focus:border-primary focus:ring-2 focus:ring-ring"
          />
        </Fragment>
      ))}
    </div>
  );
}
