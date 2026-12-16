"use client";

import { useId, useState, type ReactNode } from "react";
import { Command } from "cmdk";
import { Check, ChevronsUpDown, LoaderCircle, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { fieldControlClass } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface ComboboxProps<T> {
  id?: string;
  value: T | null;
  onChange: (value: T) => void;
  /** Options for the current search text (filtering happens on the server). */
  items: readonly T[];
  getKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  renderValue: (item: T) => ReactNode;
  search: string;
  onSearchChange: (search: string) => void;
  loading?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Extra row pinned under the results, e.g. "Create donor". Receives a close callback. */
  footer?: (close: () => void) => ReactNode;
  disabled?: boolean;
  "aria-invalid"?: boolean;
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
  loading = false,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "No results",
  footer,
  disabled,
  ...aria
}: ComboboxProps<T>) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const selectedKey = value ? getKey(value) : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-haspopup="listbox"
          disabled={disabled}
          className={cn(fieldControlClass, "flex h-9 items-center justify-between gap-2 text-start")}
          {...aria}
        >
          {/* Full-strength muted text: at 80% opacity the prompt fell below the AA contrast ratio. */}
          <span className={cn("min-w-0 flex-1 truncate", !value && "text-muted-fg")}>
            {value ? renderValue(value) : placeholder}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="p-0">
        <Command shouldFilter={false} label={searchPlaceholder}>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 shrink-0 text-muted" aria-hidden="true" />
            <Command.Input
              value={search}
              onValueChange={onSearchChange}
              placeholder={searchPlaceholder}
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-fg/80"
            />
            {loading ? <LoaderCircle className="size-4 shrink-0 animate-spin text-muted" aria-hidden="true" /> : null}
          </div>
          <Command.List id={listId} className="max-h-64 overflow-y-auto p-1">
            {!loading && items.length === 0 ? (
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted">{emptyText}</Command.Empty>
            ) : null}
            {items.map((item) => {
              const key = getKey(item);
              return (
                <Command.Item
                  key={key}
                  value={key}
                  onSelect={() => {
                    onChange(item);
                    setOpen(false);
                  }}
                  className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none data-[selected=true]:bg-muted"
                >
                  <span className="min-w-0 flex-1">{renderItem(item)}</span>
                  {key === selectedKey ? <Check className="size-4 shrink-0 text-primary-text" aria-hidden="true" /> : null}
                </Command.Item>
              );
            })}
          </Command.List>
          {footer ? <div className="border-t border-border p-1">{footer(() => setOpen(false))}</div> : null}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
