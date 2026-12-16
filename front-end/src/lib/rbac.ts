import { PERMISSIONS, type Permission, type UserRole } from "@hope/shared";

export type { Permission, UserRole };

/**
 * UI-only permission checks: they decide what to *show*. The API is the authority
 * and re-checks every request.
 */
export function can(permissions: readonly Permission[] | null | undefined, permission: Permission): boolean {
  return permissions?.includes(permission) ?? false;
}

export function canAny(
  permissions: readonly Permission[] | null | undefined,
  required: readonly Permission[],
): boolean {
  return required.some((p) => can(permissions, p));
}

export function canAll(
  permissions: readonly Permission[] | null | undefined,
  required: readonly Permission[],
): boolean {
  return required.every((p) => can(permissions, p));
}

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
