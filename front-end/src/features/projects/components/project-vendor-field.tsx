"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { VendorRef } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/form";
import { fetchVendorOptions, vendorKeys } from "@/features/vendors/api";
import { VendorLabel } from "@/features/vendors/components/vendor-labels";

export function useVendorOptions() {
  return useQuery({
    queryKey: vendorKeys.options,
    queryFn: ({ signal }) => fetchVendorOptions(signal),
    gcTime: 0,
  });
}

export function ProjectVendorField({
  options,
  current,
  value,
  onChange,
  error,
  latest,
}: {
  options: ReturnType<typeof useVendorOptions>;
  current?: VendorRef | null;
  value: string;
  onChange: (id: string) => void;
  error?: string;
  latest?: string;
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(50);
  const active = options.data?.data ?? [];
  // A switched-off vendor remains available on the project that already has it.
  const all = current && !active.some((v) => v.id === current.id) ? [current, ...active] : active;
  const term = search.trim().toLowerCase();
  const matches = term
    ? all.filter(
        (v) => v.name.toLowerCase().includes(term) || v.vendorCode.toLowerCase().includes(term),
      )
    : all;
  const items: (VendorRef | null)[] = matches.slice(0, limit);
  if (!term) items.unshift(null);
  const label = (vendor: VendorRef | null) =>
    vendor ? <VendorLabel vendor={vendor} /> : "No vendor";
  return (
    <Field
      label="Vendor"
      latest={latest}
      optional
      error={error}
      hint={
        options.isError
          ? "Couldn’t load vendors. Saving will leave the vendor unchanged."
          : undefined
      }
    >
      {(control) => (
        <>
          <Combobox<VendorRef | null>
            {...control}
            items={items}
            value={options.isError ? (current ?? null) : (all.find((v) => v.id === value) ?? null)}
            onChange={(v) => {
              onChange(v?.id ?? "");
              setSearch("");
              setLimit(50);
            }}
            getKey={(v) => v?.id ?? "none"}
            renderItem={label}
            renderValue={label}
            search={search}
            onSearchChange={(text) => {
              setSearch(text);
              setLimit(50);
            }}
            loading={options.isPending}
            disabled={options.isPending || options.isError}
            placeholder={options.isPending && !current ? "Loading vendors…" : "No vendor"}
            searchPlaceholder="Search vendors by name or ID"
            emptyText="No matching vendors"
            footer={
              matches.length > limit
                ? () => (
                    <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 50)}>
                      Show more vendors
                    </Button>
                  )
                : undefined
            }
          />
          {options.isError && (
            <Button
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => void options.refetch()}
            >
              Retry vendors
            </Button>
          )}
        </>
      )}
    </Field>
  );
}
