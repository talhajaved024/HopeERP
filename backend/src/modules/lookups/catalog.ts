import { asc, eq, sql } from "drizzle-orm";
import {
  PERMISSIONS,
  type DataScope,
  STATUS_KINDS,
  type LookupOption,
  type LookupTone,
  type Permission,
  type ProjectSeries,
  type ProjectTypeOption,
  type StatusKind,
  type StatusOption,
} from "@hope/shared";
import { db } from "../../db/client";
import {
  donationSources,
  notificationKinds,
  paymentMethods,
  permissions,
  projectNames,
  projectTypes,
  roleNotificationKinds,
  rolePermissions,
  roles,
  statusLabels,
} from "../../db/tables";

/**
 * Roles, their permissions and the display lists, read from the database (migration 0007) and
 * cached for a few seconds only: every request checks permissions, so this saves reading five
 * tables per request while a change in the database still applies within CACHE_MS everywhere.
 */
const CACHE_MS = 5_000;

export interface RoleInfo {
  code: string;
  label: string;
  description: string;
  sortOrder: number;
  mfaRequired: boolean;
  isSuper: boolean;
  /** Which records the role's accounts see (migration 0043). A super admin always sees all. */
  dataScope: DataScope;
  permissions: ReadonlySet<Permission>;
  /** Notification kinds this role receives AND holds the permission for (migration 0019). */
  notificationKinds: ReadonlySet<string>;
}

export interface NotificationKindInfo {
  code: string;
  label: string;
  tone: LookupTone;
  permission: string;
}

export interface Catalog {
  roles: ReadonlyMap<string, RoleInfo>;
  /** Roles in display order. */
  roleList: readonly RoleInfo[];
  paymentMethods: readonly LookupOption[];
  /** Admin → Lookups (migration 0032): active entries, in display order. */
  projectNames: readonly LookupOption[];
  projectTypes: readonly ProjectTypeOption[];
  donationSources: readonly LookupOption[];
  statuses: Readonly<Record<StatusKind, readonly StatusOption[]>>;
  notificationKinds: ReadonlyMap<string, NotificationKindInfo>;
}

/** Anything unexpected in the column means "own" (fail closed: never widen what is seen). */
const toDataScope = (value: string): DataScope => (value === "all" || value === "role" ? value : "own");

const isPermission = (code: string): code is Permission => (PERMISSIONS as readonly string[]).includes(code);

async function load(): Promise<Catalog> {
  // Admin → Lookups: only entries that are switched on, in the order the administrator set.
  const [nameRows, typeRows, sourceRows] = await Promise.all([
    db.select({ code: projectNames.code, label: projectNames.label }).from(projectNames).where(eq(projectNames.isActive, true)).orderBy(asc(projectNames.sortOrder), asc(projectNames.label)),
    db.select({ code: projectTypes.code, label: projectTypes.label, projectCode: projectTypes.projectCode, serialSeries: sql<ProjectSeries | null>`${projectTypes.serialSeries}` }).from(projectTypes).where(eq(projectTypes.isActive, true)).orderBy(asc(projectTypes.sortOrder), asc(projectTypes.label)),
    db.select({ code: donationSources.code, label: donationSources.label }).from(donationSources).where(eq(donationSources.isActive, true)).orderBy(asc(donationSources.sortOrder), asc(donationSources.label)),
  ]);
  const [roleRows, grantRows, permissionRows, methodRows, statusRows, kindRows, subscriptionRows] = await Promise.all([
    db.select().from(roles).orderBy(asc(roles.sortOrder), asc(roles.code)),
    db.select().from(rolePermissions),
    db.select({ code: permissions.code }).from(permissions),
    db.select().from(paymentMethods).where(eq(paymentMethods.isActive, true)).orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.code)),
    db.select().from(statusLabels).orderBy(asc(statusLabels.sortOrder), asc(statusLabels.code)),
    db.select().from(notificationKinds).orderBy(asc(notificationKinds.sortOrder), asc(notificationKinds.code)),
    db.select().from(roleNotificationKinds),
  ]);

  // Every permission the code checks must exist, or a role could never be granted it.
  const known = new Set(permissionRows.map((p) => p.code));
  const missing = PERMISSIONS.filter((p) => !known.has(p));
  if (missing.length > 0) throw new Error(`app.permissions is missing: ${missing.join(", ")}`);

  const granted = new Map<string, Set<Permission>>();
  for (const { roleCode, permission } of grantRows) {
    if (!isPermission(permission)) continue;
    const set = granted.get(roleCode) ?? new Set<Permission>();
    set.add(permission);
    granted.set(roleCode, set);
  }
  const kinds = new Map(
    kindRows.map((k): [string, NotificationKindInfo] => [k.code, { code: k.code, label: k.label, tone: k.tone as LookupTone, permission: k.permission }]),
  );
  // A subscription only counts while the role also holds the kind's permission.
  const subscribed = new Map<string, Set<string>>();
  for (const { roleCode, kindCode } of subscriptionRows) {
    const kind = kinds.get(kindCode);
    if (!kind || !isPermission(kind.permission) || !granted.get(roleCode)?.has(kind.permission)) continue;
    const set = subscribed.get(roleCode) ?? new Set<string>();
    set.add(kindCode);
    subscribed.set(roleCode, set);
  }
  const roleList = roleRows.map((r): RoleInfo => ({
    code: r.code,
    label: r.label,
    description: r.description,
    sortOrder: r.sortOrder,
    mfaRequired: r.mfaRequired,
    isSuper: r.isSuper,
    dataScope: r.isSuper ? "all" : toDataScope(r.dataScope),
    permissions: granted.get(r.code) ?? new Set(),
    notificationKinds: subscribed.get(r.code) ?? new Set(),
  }));

  const statuses = Object.fromEntries(STATUS_KINDS.map((kind) => [kind, [] as StatusOption[]])) as Record<StatusKind, StatusOption[]>;
  for (const row of statusRows) {
    const list = statuses[row.kind as StatusKind] as StatusOption[] | undefined;
    list?.push({ code: row.code, label: row.label, tone: row.tone as LookupTone });
  }

  return {
    roles: new Map(roleList.map((r) => [r.code, r])),
    roleList,
    paymentMethods: methodRows.map((m) => ({ code: m.code, label: m.label })),
    projectNames: nameRows,
    projectTypes: typeRows,
    donationSources: sourceRows,
    statuses,
    notificationKinds: kinds,
  };
}

let cached: { at: number; value: Promise<Catalog> } | null = null;

export function getCatalog(): Promise<Catalog> {
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    const value = load();
    cached = { at: Date.now(), value };
    // A failed load must not be cached.
    value.catch(() => {
      if (cached?.value === value) cached = null;
    });
  }
  return cached.value;
}

/** Forget the cached catalog (tests, or after an operator changes the tables). */
export function invalidateCatalog(): void {
  cached = null;
}

export async function roleInfo(role: string): Promise<RoleInfo | undefined> {
  return (await getCatalog()).roles.get(role);
}

export async function hasPermission(role: string, permission: Permission): Promise<boolean> {
  return (await roleInfo(role))?.permissions.has(permission) ?? false;
}

export async function permissionsOf(role: string): Promise<Permission[]> {
  const info = await roleInfo(role);
  return info ? PERMISSIONS.filter((p) => info.permissions.has(p)) : [];
}

/** Unknown roles are treated as requiring two-step verification (fail closed). */
export async function requiresMfa(role: string): Promise<boolean> {
  return (await roleInfo(role))?.mfaRequired ?? true;
}

export async function isSuperRole(role: string): Promise<boolean> {
  return (await roleInfo(role))?.isSuper ?? false;
}

/**
 * Which records accounts with this role see. Unknown roles see only their own (fail closed).
 */
export async function dataScopeOf(role: string): Promise<DataScope> {
  return (await roleInfo(role))?.dataScope ?? "own";
}

export async function roleLabel(role: string): Promise<string> {
  return (await roleInfo(role))?.label ?? role;
}

export async function paymentMethodLabel(code: string): Promise<string> {
  return (await getCatalog()).paymentMethods.find((m) => m.code === code)?.label ?? code;
}
