import { z } from "zod";
import { ROLE_CODE_PATTERN, type Permission } from "./constants";

/** A role code. Whether it exists, and whether the caller may assign it, is checked by the API. */
export const userRoleSchema = z.string().trim().regex(ROLE_CODE_PATTERN, "Choose a role");

/**
 * Which records a role's accounts see (migrations 0043 and 0066):
 *   all  every record (always for the super admin);
 *   own  only what the user added. A donation and everything on it belongs to whoever recorded
 *        the donation; a donor to whoever added it. Donor names, projects and lookups are shared;
 *   role what anyone with the same role added: project managers see each other's records.
 */
export const DATA_SCOPES = ["all", "role", "own"] as const;
export type DataScope = (typeof DATA_SCOPES)[number];

/** PATCH /v1/admin/roles/:code */
export const roleScopeUpdateSchema = z.object({ dataScope: z.enum(DATA_SCOPES) });
export type RoleScopeUpdate = z.infer<typeof roleScopeUpdateSchema>;
export const roleCodeParamsSchema = z.object({ code: z.string().regex(ROLE_CODE_PATTERN) });

/** GET /v1/admin/roles: every role with what it may do and see (super admins only). */
export interface RoleSummary {
  code: string;
  label: string;
  description: string;
  isSuper: boolean;
  mfaRequired: boolean;
  dataScope: DataScope;
  permissions: Permission[];
  /** Active accounts holding the role. */
  activeUsers: number;
}
