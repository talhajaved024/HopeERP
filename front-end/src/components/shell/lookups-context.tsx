"use client";

import { createContext, use, useMemo, type ReactNode } from "react";
import type { LookupOption, ProjectTypeOption, Lookups, LookupTone, RoleOption, StatusKind, StatusOption } from "@hope/shared";

/**
 * Every list the portal shows — roles, payment methods, status labels — comes from the database
 * through GET /v1/lookups (loaded once per page by the portal layout). Nothing here is a copy:
 * an unknown code is shown as itself, prettified.
 */
export const LookupsContext = createContext<Lookups | null>(null);

export function LookupsProvider({ lookups, children }: { lookups: Lookups; children: ReactNode }) {
  return <LookupsContext value={lookups}>{children}</LookupsContext>;
}

const prettify = (code: string) => {
  const text = code.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export interface LookupHelpers {
  /** Roles the signed-in user may see and assign, in display order. */
  roles: readonly RoleOption[];
  paymentMethods: readonly LookupOption[];
  /** Admin → Lookups: approved project names, project types, and where donations come from. */
  projectNames: readonly LookupOption[];
  projectTypes: readonly ProjectTypeOption[];
  donationSources: readonly LookupOption[];
  /** The statuses of one kind, in display order. */
  statuses: (kind: StatusKind) => readonly StatusOption[];
  status: (code: string, kind?: StatusKind) => { label: string; tone: LookupTone };
  statusLabel: (code: string, kind?: StatusKind) => string;
  paymentMethodLabel: (code: string) => string;
  role: (code: string) => RoleOption | undefined;
  roleLabel: (code: string) => string;
}

export function lookupHelpers(lookups: Lookups): LookupHelpers {
  const byCode = new Map<string, StatusOption>();
  for (const list of Object.values(lookups.statuses)) {
    for (const option of list) if (!byCode.has(option.code)) byCode.set(option.code, option);
  }
  const status = (code: string, kind?: StatusKind) => {
    const found = kind ? lookups.statuses[kind]?.find((s) => s.code === code) : byCode.get(code);
    return found ?? { label: prettify(code), tone: "neutral" as const };
  };
  const role = (code: string) => lookups.roles.find((r) => r.code === code);
  return {
    roles: lookups.roles,
    paymentMethods: lookups.paymentMethods,
    // Optional chaining: a page rendered before the lists existed must not break.
    projectNames: lookups.projectNames ?? [],
    projectTypes: lookups.projectTypes ?? [],
    donationSources: lookups.donationSources ?? [],
    statuses: (kind) => lookups.statuses[kind] ?? [],
    status,
    statusLabel: (code, kind) => status(code, kind).label,
    paymentMethodLabel: (code) => lookups.paymentMethods.find((m) => m.code === code)?.label ?? prettify(code),
    role,
    roleLabel: (code) => role(code)?.label ?? prettify(code),
  };
}

export function useLookups(): LookupHelpers {
  const lookups = use(LookupsContext);
  if (!lookups) throw new Error("useLookups must be used inside the portal shell");
  return useMemo(() => lookupHelpers(lookups), [lookups]);
}

/** A payment method's name from the database, for tables and summaries. */
export function PaymentMethodName({ code }: { code: string }) {
  return <>{useLookups().paymentMethodLabel(code)}</>;
}
