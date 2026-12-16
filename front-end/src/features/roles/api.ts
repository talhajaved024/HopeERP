import type { RoleScopeUpdate, RoleSummary } from "@hope/shared";
import { bffGet, bffPatch } from "@/lib/bff-client";

/** Admin → Roles (super admins only): which records each role sees. */
export const rolesKey = ["admin-roles"] as const;

export const fetchRoles = (signal?: AbortSignal) => bffGet<RoleSummary[]>("/admin/roles", signal);
export const updateRoleScope = (code: string, body: RoleScopeUpdate) =>
  bffPatch<RoleSummary>(`/admin/roles/${encodeURIComponent(code)}`, body);
