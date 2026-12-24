"use client";

import { useId, useState, type ReactNode, type Ref } from "react";
import { Command } from "cmdk";
import { Check, ChevronsUpDown, LoaderCircle, Search } from "lucide-react";
import { choices, type ChoiceProps } from "./choices";
import { cn } from "@/lib/utils";
import { fieldControlClass } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface ComboboxProps<T> {
  id?: string;
  ref?: Ref<HTMLButtonElement>;
  className?: string;
  autoFocus?: boolean;
  onBlur?: ChoiceProps["onBlur"];
  triggerValue?: string;
  isDisabled?: (item: T) => boolean;
  filterText?: (item: T) => string;
  value: T | null;
  onChange: (value: T) => void;
  /** Options for the current search text (filtering happens on the server). */
  items: readonly T[];
  getKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  renderValue: (item: T) => ReactNode;
  search?: string;
  onSearchChange?: (search: string) => void;
  loading?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Extra row pinned under the results, e.g. "Create donor". Receives a close callback. */
  footer?: (close: () => void) => ReactNode;
  disabled?: boolean;
  "aria-invalid"?: ChoiceProps["aria-invalid"];
  "aria-describedby"?: string;
}

export function Combobox<T>({
  id,
  value,
  onChange,
  items,
  getKey,
  renderItem,
  renderValue,
  search,
  onSearchChange,
  filterText,
  isDisabled,
  triggerValue,
  className,
  loading = false,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "No results",
  footer,
  disabled,
  ...aria
}: ComboboxProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const visible =
    filterText && query.trim()
      ? items.filter((item) => filterText(item).toLowerCase().includes(query.trim().toLowerCase()))
      : items;
  function changeOpen(next: boolean) {
    if (!next) setQuery("");
    setOpen(next);
  }
  const listId = useId();
  const selectedKey = value ? getKey(value) : null;

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          value={triggerValue}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              changeOpen(true);
            }
          }}
          aria-haspopup="listbox"
          disabled={disabled}
          className={cn(
            fieldControlClass,
            "flex h-9 items-center justify-between gap-2 text-start",
            className,
          )}
          {...aria}
        >
          {/* Full-strength muted text: at 80% opacity the prompt fell below the AA contrast ratio. */}
          <span className={cn("min-w-0 flex-1 truncate", !value && "text-muted-fg")}>
            {value ? renderValue(value) : placeholder}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={8}
        aria-label={searchPlaceholder}
        className="max-w-[calc(100vw-1rem)] p-0"
      >
        <Command shouldFilter={false} label={searchPlaceholder}>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 shrink-0 text-muted" aria-hidden="true" />
            <Command.Input
              value={search ?? query}
              onValueChange={onSearchChange ?? setQuery}
              placeholder={searchPlaceholder}
              className="h-11 w-full bg-transparent text-base outline-none sm:h-9 sm:text-sm placeholder:text-muted-fg/80"
            />
            {loading ? (
              <LoaderCircle className="size-4 shrink-0 animate-spin text-muted" aria-hidden="true" />
            ) : null}
          </div>
          <div id={listId}>
            <Command.List className="max-h-[min(16rem,calc(var(--radix-popover-content-available-height)-4rem))] overflow-y-auto p-1">
              {!loading && visible.length === 0 ? (
                <Command.Empty className="px-3 py-6 text-center text-sm text-muted">
                  {emptyText}
                </Command.Empty>
              ) : null}
              {visible.map((item) => {
                const key = getKey(item);
                return (
                  <Command.Item
                    key={key}
                    value={":" + key}
                    data-option={key}
                    disabled={isDisabled?.(item)}
                    onSelect={() => {
                      onChange(item);
                      changeOpen(false);
                    }}
                    className="flex min-h-11 cursor-pointer text-base [overflow-wrap:anywhere] data-[disabled=true]:text-muted-fg sm:min-h-9 sm:text-sm items-center gap-2 rounded-md px-2.5 py-1.5 outline-none data-[selected=true]:bg-muted"
                  >
                    <span className="min-w-0 flex-1">{renderItem(item)}</span>
                    {key === selectedKey ? (
                      <Check className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
                    ) : null}
                  </Command.Item>
                );
              })}
            </Command.List>
          </div>
          {footer ? (
            <div className="border-t border-border p-1">{footer(() => changeOpen(false))}</div>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Same option declarations as Select, filtered locally in the existing command list. */
export function SearchableSelect({ value, onChange, children, required, name, ...trigger }: ChoiceProps) {
  const items = choices(children);
  const current = String(value ?? "");
  const selected = items.find((item) => item.value === current);
  return (
    <>
      {name && <input type="hidden" name={name} value={current} disabled={trigger.disabled} />}
      <Combobox
        {...trigger}
        aria-required={required}
        triggerValue={current}
        value={selected ?? null}
        placeholder={current}
        onChange={(item) => onChange?.(item.value)}
        items={items}
        getKey={(item) => item.value}
        filterText={(item) => item.label}
        renderItem={(item) => item.label}
        renderValue={(item) => item.label}
        isDisabled={(item) => !!item.disabled}
      />
    </>
  );
}
