"use client";

import { CircleCheck, CircleDashed, CircleDot, CircleX, Clock, LoaderCircle, type LucideIcon } from "lucide-react";
import type { LookupTone, StatusKind } from "@hope/shared";
import { Badge } from "@/components/ui/badge";
import { useLookups } from "@/components/shell/lookups-context";

/** A badge is never colour-only (docs/01-frontend.md §3): each tone also has its own icon. */
export const TONE_ICON: Record<LookupTone, LucideIcon> = {
  success: CircleCheck,
  warning: Clock,
  info: LoaderCircle,
  danger: CircleX,
  neutral: CircleDashed,
  primary: CircleDot,
};

/** Label and tone come from the database (app.status_labels via GET /v1/lookups). */
export function StatusBadge({ status, kind, className }: { status: string; kind?: StatusKind; className?: string }) {
  const { label, tone } = useLookups().status(status, kind);
  const Icon = TONE_ICON[tone];
  return (
    <Badge tone={tone} className={className} data-status={status}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}

/**
 * A badge whose label and tone are already known. The donor area uses it: it cannot read the
 * staff lookups, so the API sends each status's wording and tone with the record.
 */
export function ToneBadge({ label, tone, className }: { label: string; tone: LookupTone; className?: string }) {
  const Icon = TONE_ICON[tone];
  return (
    <Badge tone={tone} className={className}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}
