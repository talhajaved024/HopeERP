"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { Select as Radix } from "radix-ui";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { fieldControlClass } from "./input";
import { choices, type ChoiceProps } from "./choices";
import { PageNonce } from "./nonce";

// Encode every value, including "", without reserving a possible lookup code.
// Radix can report "" when its hidden form select reconciles late options.
const encode = (value: string) => ":" + value;

export function Select({
  value,
  defaultValue,
  name,
  onChange,
  required,
  disabled,
  className,
  children,
  ...trigger
}: ChoiceProps) {
  const nonce = useContext(PageNonce);
  const inactive = useRef<HTMLElement[]>([]);
  function restore() {
    for (const layer of inactive.current) layer.inert = false;
    inactive.current = [];
  }
  const [list, setList] = useState<HTMLDivElement | null>(null);
  // Radix hides the background from assistive technology while trapping focus.
  // Exclude those same layers from native tab navigation until the list closes.
  useEffect(() => {
    if (!list) return;
    const layers = document.querySelectorAll<HTMLElement>("[data-aria-hidden=true]:not([inert])");
    inactive.current = Array.from(layers);
    layers.forEach((layer) => {
      layer.inert = true;
    });
    return restore;
  }, [list]);
  const options = choices(children);
  const [local, setLocal] = useState(defaultValue ?? "");
  const current = String(value ?? local);
  const selected = options.find((option) => option.value === current);
  return (
    <Radix.Root
      onOpenChange={(open) => {
        if (!open) restore();
      }}
      value={encode(current)}
      disabled={disabled}
      required={required}
      onValueChange={(key) => {
        if (!key.startsWith(":")) return;
        const next = key.slice(1);
        if (value === undefined) setLocal(next);
        onChange?.(next);
      }}
    >
      {name && <input type="hidden" name={name} value={current} disabled={disabled} />}
      <Radix.Trigger
        {...trigger}
        value={current}
        className={cn(
          fieldControlClass,
          "flex h-9 items-center justify-between gap-2 text-start [&>span:first-child]:truncate",
          className,
        )}
      >
        <Radix.Value>{selected?.label ?? current}</Radix.Value>
        <Radix.Icon asChild>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-fg" />
        </Radix.Icon>
      </Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          ref={setList}
          position="popper"
          align="start"
          sideOffset={5}
          collisionPadding={8}
          className="z-[60] max-h-[min(22rem,var(--radix-select-content-available-height))] w-max max-w-[calc(100vw-1rem)] min-w-[var(--radix-select-trigger-width)] animate-pop-in overflow-hidden rounded-card border border-border bg-surface text-fg shadow-soft"
        >
          <Radix.ScrollUpButton className="flex h-6 justify-center">
            <ChevronUp aria-hidden />
          </Radix.ScrollUpButton>
          <Radix.Viewport nonce={nonce} className="p-1">
            {options.map((option) => (
              <Radix.Item
                key={option.value}
                value={encode(option.value)}
                data-option={option.value}
                textValue={option.label}
                disabled={option.disabled}
                className="relative flex min-h-11 cursor-pointer items-center rounded-md py-2 ps-8 pe-3 text-base [overflow-wrap:anywhere] outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:text-muted-fg data-[highlighted]:bg-muted data-[state=checked]:font-medium sm:min-h-9 sm:text-sm"
              >
                <Radix.ItemIndicator className="absolute start-2">
                  <Check className="size-4 text-primary-text" />
                </Radix.ItemIndicator>
                <Radix.ItemText>{option.label}</Radix.ItemText>
              </Radix.Item>
            ))}
          </Radix.Viewport>
          <Radix.ScrollDownButton className="flex h-6 justify-center">
            <ChevronDown aria-hidden />
          </Radix.ScrollDownButton>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
