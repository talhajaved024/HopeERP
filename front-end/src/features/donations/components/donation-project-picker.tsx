"use client";

import { useState, type ReactNode } from "react";
import type { Project } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/form";
import { SEARCH_DEBOUNCE_MS } from "@/features/donors/api";
import { useMatchingProjects } from "@/features/projects/hooks/use-matching-projects";
import { formatMoney } from "@/lib/format";
import { useDebouncedValue } from "@/lib/hooks";

interface Props {
  title: string;
  type: string | null;
  currency: string;
  value: Project | null;
  onChange: (project: Project | null) => void;
  error?: string;
}

const later = "Decide later";

export function DonationProjectPicker({ title, type, currency, value, onChange, error }: Props) {
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search.trim(), SEARCH_DEBOUNCE_MS);
  const { query, matches } = useMatchingProjects(title, type, currency, term);
  const pending = term !== search.trim() || query.isPlaceholderData || query.isPending;
  const empty = !pending && !query.isError && !matches.length && !query.hasNextPage;
  const hint = value
    ? "The whole donation is allocated to this project."
    : empty && !term
      ? `No open ${[title, type].filter(Boolean).join(", ")} project yet. You can attach the donation later.`
      : undefined;

  let footer: ReactNode;
  if (!pending && query.isError) {
    footer = (
      <Button
        variant="ghost"
        onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}
      >
        Couldn&apos;t load projects. Retry
      </Button>
    );
  } else if (!pending && query.hasNextPage) {
    footer = (
      <Button
        variant="ghost"
        loading={query.isFetchingNextPage}
        onClick={() => void query.fetchNextPage()}
      >
        Load more projects
      </Button>
    );
  } else if (empty) {
    footer = (
      <p role="status" className="px-3 py-2 text-sm text-muted">
        No matching open projects in {currency}
      </p>
    );
  }

  return (
    <Field label="Which project" optional error={error} hint={hint}>
      {(control) => (
        <Combobox<Project | typeof later>
          {...control}
          items={pending ? [later] : [later, ...matches]}
          value={value ?? later}
          onChange={(item) => {
            setSearch("");
            onChange(item === later ? null : item);
          }}
          getKey={(item) => (item === later ? later : item.id)}
          search={search}
          onSearchChange={setSearch}
          loading={pending}
          searchPlaceholder="Search by serial"
          renderValue={(item) => (item === later ? later : <CodeText>{item.projectCode}</CodeText>)}
          renderItem={(item) =>
            item === later ? (
              later
            ) : (
              <span className="flex flex-col gap-1 break-words">
                <CodeText>{item.projectCode}</CodeText>
                <span className="text-xs text-muted">
                  {item.deploymentArea || "No area recorded"} ·{" "}
                  {item.fundingGap === null
                    ? "No estimate"
                    : "Gap " + formatMoney(item.fundingGap, item.currency)}
                </span>
              </span>
            )
          }
          footer={footer ? () => footer : undefined}
        />
      )}
    </Field>
  );
}
