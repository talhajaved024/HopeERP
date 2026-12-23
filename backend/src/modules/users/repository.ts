import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { UserListQuery, UserRole } from "@hope/shared";
import type { Executor } from "../../db/client";
import { mfaRecoveryCodes, users } from "../../db/tables";
import type { CursorKey } from "../../lib/pagination";

export type UserRow = typeof users.$inferSelect;

function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * `includeSuper: false` leaves out super admins entirely: everyone but a super admin lists users
 * as if they did not exist.
 */
export function list(
  ex: Executor,
  query: UserListQuery,
  cursor: CursorKey | undefined,
  { includeSuper }: { includeSuper: boolean },
): Promise<UserRow[]> {
  const where: SQL[] = [];
  if (!includeSuper) {
    where.push(sql`NOT EXISTS (SELECT 1 FROM app.roles r WHERE r.code = ${users.role} AND r.is_super)`);
  }
  if (query.role) where.push(eq(users.role, query.role));
  if (query.active !== undefined) where.push(eq(users.isActive, query.active));
  if (query.search) {
    const contains = `%${likeLiteral(query.search)}%`;
    where.push(sql`(${users.fullName} ILIKE ${contains} OR ${users.email}::text ILIKE ${contains})`);
  }
  if (cursor) {
    where.push(
      sql`(${users.createdAt}, ${users.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`,
    );
  }
  return ex
    .select()
    .from(users)
    .where(and(...where))
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(query.limit + 1);
}

export async function findById(ex: Executor, id: string): Promise<UserRow | undefined> {
  const [row] = await ex.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}

/** Locks the row so concurrent admin changes to the same user are serialised. */
export async function lockById(ex: Executor, id: string): Promise<UserRow | undefined> {
  const [row] = await ex.select().from(users).where(eq(users.id, id)).for("update");
  return row;
}

export interface NewUserRow {
  id?: string;
  avatarKey?: string | null;
  email: string;
  fullName: string;
  role: UserRole;
  /** Null for an invited user until they choose a password. */
  passwordHash: string | null;
}

export async function insert(ex: Executor, input: NewUserRow): Promise<UserRow> {
  const [row] = await ex.insert(users).values(input).returning();
  if (!row) throw new Error("User insert returned no row");
  return row;
}

export interface UserPatch {
  fullName?: string;
  role?: UserRole;
  isActive?: boolean;
  avatarKey?: string | null;
  /** Appointed as Assistant Manager from now (true), or no longer (false). */
  assistant?: boolean;
}

export async function update(ex: Executor, id: string, patch: UserPatch): Promise<UserRow> {
  const [row] = await ex
    .update(users)
    .set({
      ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.avatarKey !== undefined ? { avatarKey: patch.avatarKey } : {}),
      ...(patch.assistant !== undefined ? { assistantSince: patch.assistant ? sql`now()` : null } : {}),
    })
    .where(eq(users.id, id))
    .returning();
  if (!row) throw new Error("User update returned no row");
  return row;
}

/** Removes the authenticator secret and every recovery code. */
export async function clearMfa(ex: Executor, id: string): Promise<void> {
  await ex.update(users).set({ totpSecretEnc: null }).where(eq(users.id, id));
  await ex.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, id));
}
