"use client";

import { useRef, type AriaAttributes } from "react";
import { Slider as Radix } from "radix-ui";
import { cn } from "@/lib/utils";

interface Props extends AriaAttributes {
  id?: string;
  className?: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
}

export function Slider({
  className,
  value,
  min = 0,
  max = 100,
  step,
  disabled,
  onChange,
  onCommit,
  ...thumb
}: Props) {
  // Radix commits every repeated keydown. Wait for keyup, just as for pointer release.
  const keyboard = useRef(false);
  const pending = useRef<number | null>(null);
  function finish() {
    keyboard.current = false;
    const last = pending.current;
    pending.current = null;
    if (last !== null) onCommit?.(last);
  }
  return (
    <Radix.Root
      value={[value]}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onKeyDownCapture={(event) => {
        if (/^(Arrow|Page|Home|End)/.test(event.key)) keyboard.current = true;
      }}
      onKeyUp={finish}
      onBlur={finish}
      onValueChange={([next]) => {
        if (next !== undefined) onChange(next);
      }}
      onValueCommit={([next]) => {
        if (next === undefined) return;
        if (keyboard.current) pending.current = next;
        else onCommit?.(next);
      }}
      className={cn(
        "relative flex h-8 w-full touch-none items-center select-none data-[disabled]:opacity-60",
        className,
      )}
    >
      <Radix.Track className="relative h-2 w-full overflow-hidden rounded-full bg-border">
        <Radix.Range className="absolute h-full bg-primary-solid" />
      </Radix.Track>
      <Radix.Thumb
        {...thumb}
        className="block size-6 rounded-full border-2 border-primary bg-surface shadow-xs"
      />
    </Radix.Root>
  );
}
