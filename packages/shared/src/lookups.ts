import type { ProjectSeries } from "./project-serials";
import type { DataScope } from "./rbac";

/**
 * GET /v1/lookups — every list the portal shows, read from the database (app.roles,
 * app.payment_methods, app.status_labels). The portal keeps no copies of these lists.
 */
export type LookupTone = "neutral" | "primary" | "info" | "success" | "warning" | "danger";

export interface RoleOption {
  code: string;
  label: string;
  description: string;
  /** Accounts with this role must set up two-step verification. */
  mfaRequired: boolean;
  /** The super admin role; only ever listed for a super admin. */
  isSuper: boolean;
  /** Which records accounts with this role see (Admin → Roles). */
  dataScope: DataScope;
}

export interface LookupOption {
  code: string;
  label: string;
}

/** A project type and the project name it belongs to (null: not linked yet, so not offered). */
export interface ProjectTypeOption extends LookupOption {
  projectCode: string | null;
  /** The serial series its projects are numbered in (FH…, FM…, FS…); null: HP-YYYY-NNNN. */
  serialSeries: ProjectSeries | null;
}

export interface StatusOption extends LookupOption {
  tone: LookupTone;
}

export const STATUS_KINDS = [
  "payment_status",
  "project_status",
  "receipt_status",
  "image_stage",
  "import_status",
  "activity",
  /** Tables offered in the audit log filter. */
  "audit_table",
  /** Audit log actions; codes are the lower-cased action names (INSERT → insert). */
  "audit_action",
  /** Kinds of entries on a donor's timeline. */
  "timeline_event",
  /** Security monitoring (Anomalies screen). */
  "security_event",
  "anomaly_kind",
  "anomaly_severity",
  /** A donor's gender, as the tracking sheet records it. */
  "gender",
  /** What was agreed when a donation was recorded: paid in full, or in installments. */
  "payment_mode",
  /** Which records a role sees: all, or only those its users added (Admin → Roles). */
  "data_scope",
  /** A donor record's portal account, as staff see it (none, setup code given, waiting, active, off). */
  "portal_access",
  /** A donor account's request to be linked to a staff-added record, matched by phone number. */
  "donor_link_status",
  /** The steps a donor follows on each donation, from the gift to the completed project. */
  "donor_journey_step",
  /** A form a donor sent through a staff member's link: waiting, accepted or rejected. */
  "submission_status",
  "review_status",
  "message_status",
] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

export interface Lookups {
  /** Roles the caller may see and assign, in display order. */
  roles: RoleOption[];
  /** Active payment methods ("Paid Via"), in display order. */
  paymentMethods: LookupOption[];
  /** Approved project names, managed in Admin → Lookups: the project form's Title. */
  projectNames: LookupOption[];
  /** Project types, managed in Admin → Lookups: the project form's Type. See `projectTypesFor`. */
  projectTypes: ProjectTypeOption[];
  /** Where a donation came from, managed in Admin → Lookups. */
  donationSources: LookupOption[];
  /** Label, tone and order of each status, per kind. */
  statuses: Record<StatusKind, StatusOption[]>;
}

/**
 * The types a project with this title can have (owner's rule, 21 Dec 2026). The API enforces it and
 * the project form offers exactly these.
 *   a list      one of them must be chosen
 *   []          the project has no types: it is saved without one
 *   undefined   the title is not in the Projects list (older records): any type is accepted
 */
export function projectTypesFor(
  lookups: { projectNames: readonly LookupOption[]; projectTypes: readonly ProjectTypeOption[] },
  title: string,
): ProjectTypeOption[] | undefined {
  const wanted = title.trim().toLowerCase();
  const project = lookups.projectNames.find((p) => p.label.toLowerCase() === wanted);
  return project && lookups.projectTypes.filter((t) => t.projectCode === project.code);
}
