import { sql } from "drizzle-orm";
import { emailSchema, type AdminUser } from "@hope/shared";
import { db } from "../../db/client";
import { SYSTEM_ACTOR } from "../../db/tx";
import { conflict, validationFailed } from "../../lib/problem";
import { createUser } from "./service";

/**
 * Creates the first super admin of a fresh installation (owner's rule, 16 Dec 2026: the deployment
 * creates only this account, from an email and a password; everyone else is invited from Users).
 * Refuses once any active super admin exists — the database enforces the same rule
 * (`users_guard_super_role`), this check only makes the message clear. The password passes the
 * same rules as any other (length, breached-password check). Two-step verification is set up at
 * the first sign-in, by scanning the QR code.
 */
export async function createFirstSuperAdmin(email: string, password: string): Promise<AdminUser> {
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) throw validationFailed([{ path: "email", message: "Enter a valid email address" }]);

  const existing = await db.execute(sql`
    SELECT 1 FROM app.users u JOIN app.roles r ON r.code = u.role
    WHERE r.is_super AND u.is_active LIMIT 1`);
  if (existing.rows.length > 0) {
    throw conflict("A super admin already exists. Sign in as them and invite everyone else from Users.");
  }
  return createUser({ email: parsed.data, fullName: "Super Admin", role: "super_admin", password }, SYSTEM_ACTOR);
}
