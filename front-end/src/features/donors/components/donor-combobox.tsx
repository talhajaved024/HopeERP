"use client";

import { useState } from "react";
import { UserPlus } from "lucide-react";
import type { Donor } from "@hope/shared";
import { CodeText } from "@/components/ui/code-text";
import { Combobox } from "@/components/ui/combobox";
import { useDebouncedValue } from "@/lib/hooks";
import { SEARCH_DEBOUNCE_MS } from "@/features/donors/api";
import { useDonorSearch } from "@/features/donors/hooks/use-donors";

interface DonorComboboxProps {
  id?: string;
  value: Donor | null;
  onChange: (donor: Donor) => void;
  /** When set, a "Create donor" row is offered; receives the text typed so far. */
  onCreateRequested?: (typedName: string) => void;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

/** Donor picker backed by `GET /donors?search=` (debounced, server-side search). */
export function DonorCombobox({ value, onChange, onCreateRequested, ...rest }: DonorComboboxProps) {
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim(), SEARCH_DEBOUNCE_MS);
  const query = useDonorSearch(debounced);

  return (
    <Combobox<Donor>
      {...rest}
      value={value}
      onChange={onChange}
      items={query.data?.data ?? []}
      getKey={(donor) => donor.id}
      search={search}
      onSearchChange={setSearch}
      loading={query.isFetching}
      placeholder="Select a donor"
      searchPlaceholder="Search donors by name, code or full email"
      emptyText={query.isError ? "Couldn't load donors. Try again." : "No donors found"}
      renderValue={(donor) => (
        <span className="flex items-center gap-2">
          <span className="truncate">{donor.fullName}</span>
          <CodeText className="text-xs text-muted">{donor.donorCode}</CodeText>
        </span>
      )}
      renderItem={(donor) => (
        <span className="flex flex-col">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{donor.fullName}</span>
            <CodeText className="text-xs text-muted">{donor.donorCode}</CodeText>
          </span>
          <span className="truncate text-xs text-muted">
            {[donor.email, donor.city, donor.country].filter(Boolean).join(" · ") || "No contact details"}
          </span>
        </span>
      )}
      footer={
        onCreateRequested
          ? (close) => (
              <button
                type="button"
                onClick={() => {
                  close();
                  onCreateRequested(search.trim());
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-sm font-medium text-primary-text hover:bg-muted"
              >
                <UserPlus className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{search.trim() ? `Create donor “${search.trim()}”` : "Create a new donor"}</span>
              </button>
            )
          : undefined
      }
    />
  );
}
