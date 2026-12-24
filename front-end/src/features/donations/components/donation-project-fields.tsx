"use client";

import { SearchableSelect } from "@/components/ui/combobox";
import type { Ref } from "react";
import { projectTypesFor, type Donation, type LookupOption } from "@hope/shared";
import { useLookups } from "@/components/shell/lookups-context";
import { Field } from "@/components/ui/form";

interface Choice {
  projectNameCode?: string | null;
  projectTypeCode?: string | null;
}

function withSaved(options: readonly LookupOption[], code?: string | null, label?: string | null) {
  return code && label && !options.some((option) => option.code === code)
    ? [...options, { code, label }]
    : options;
}

export function useProjectChoice(values: Choice, saved?: Donation) {
  const lookups = useLookups();
  const names = withSaved(lookups.projectNames, saved?.projectNameCode, saved?.projectNameLabel);
  const name = names.find((n) => n.code === values.projectNameCode);
  const activeTypes = name ? (projectTypesFor(lookups, name.label) ?? []) : [];
  const types =
    saved && name?.code === saved.projectNameCode
      ? withSaved(activeTypes, saved.projectTypeCode, saved.projectTypeLabel)
      : activeTypes;
  const type = types.find((t) => t.code === values.projectTypeCode);
  // Unrelated edits must also work if this name acquired types after the donation was recorded.
  const unchanged =
    saved &&
    (name?.code ?? null) === saved.projectNameCode &&
    (type?.code ?? null) === saved.projectTypeCode;
  return { names, name, types, type, needsType: !unchanged && types.length > 0 && !type };
}

interface Props {
  typeRef?: Ref<HTMLButtonElement>;
  latestName?: string;
  latestType?: string;
  choice: ReturnType<typeof useProjectChoice>;
  onChange: (name: string, type: string) => void;
  errors: { projectNameCode?: { message?: string }; projectTypeCode?: { message?: string } };
}

export function DonationProjectFields({
  choice,
  onChange,
  errors,
  typeRef,
  latestName,
  latestType,
}: Props) {
  const lookups = useLookups();
  const { names, name, types, type } = choice;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Project" latest={latestName} optional error={errors.projectNameCode?.message}>
        {(control) => (
          <SearchableSelect
            {...control}
            value={name?.code ?? ""}
            onChange={(next) => {
              const code = next
              const selected = names.find((n) => n.code === code)
              const children = selected && projectTypesFor(lookups, selected.label)
              onChange(code, children?.length === 1 ? children[0]!.code : "")
            }}
          >
            <option value="">No project yet</option>
            {names.map((n) => (
              <option key={n.code} value={n.code}>
                {n.label}
              </option>
            ))}
          </SearchableSelect>
        )}
      </Field>
      <Field
        label="Project Type"
        latest={latestType}
        required={types.length > 0}
        error={errors.projectTypeCode?.message}
      >
        {(control) => (
          <SearchableSelect
            {...control}
            ref={typeRef}
            value={type?.code ?? ""}
            disabled={!types.length}
            onChange={(next) => onChange(name?.code ?? "", next)}
          >
            <option value="">
              {!name ? "Choose a project first" : types.length ? "Choose a type…" : "This project has no types"}
            </option>
            {types.map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
          </SearchableSelect>
        )}
      </Field>
    </div>
  );
}
