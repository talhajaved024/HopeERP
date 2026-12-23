import { eq, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { Request } from "express";
import { db, type Executor } from "../../db/client";
import { donations, donors, users } from "../../db/tables";
import { forbidden, notFound, unauthorized } from "../../lib/problem";
import { dataScopeOf } from "../lookups/catalog";

/**
 * Which records a request may see (owner's rule, 4 Dec 2026; migration 0043).
 *
 * A role sees either every record, only what the user added, or what anyone with the same role added
 * (project managers among themselves: 23 Dec 2026, migration 0066). Whoever added a record owns it:
 *  - a donation and everything on it (payments, receipts, allocations, photos and videos)
 *    belongs to whoever recorded the donation (`donations.created_by`);
 *  - a donor belongs to whoever added it (`donors.created_by`). Donor names and codes stay
 *    shared, so anyone can record a donation for any donor; email, phone, edit and remove are
 *    only for the donor's owner;
 *  - projects, beneficiaries, campaigns and lookups are shared.
 *
 * Inside an impersonation view `req.user` is the viewed user, so the view shows exactly that
 * user's records, and a record made in a view belongs to them (owner's decision).
 *
 * Every read and write of an owned record goes through this module, so the rule lives in one
 * place. A record outside the scope answers 404, the same as one that does not exist.
 */
export interface RecordScope {
  /** The signed-in user (the viewed user inside a view). */
  userId: string;
  /** True when the role sees every record. */
  all: boolean;
  /** Whose records are in scope when not all: the user's own, or those of everyone with the same role. */
  ownerIds: readonly string[];
}

export async function scopeOf(req: Request): Promise<RecordScope> {
  if (!req.user) throw unauthorized();
  return scopeFor(req.user.id, req.user.role);
}

/** `role` is the role the user works with (an Assistant Manager's is that one, not their own). */
export async function scopeFor(userId: string, role: string): Promise<RecordScope> {
  const dataScope = await dataScopeOf(role);
  if (dataScope !== "role") return { userId, all: dataScope === "all", ownerIds: [userId] };
  // By the accounts' own role too, so that a colleague's records stay shared while they are an
  // Assistant Manager. Deactivated colleagues count: their donors still need looking after.
  const members = await db
    .select({ id: users.id })
    .from(users)
    .where(or(eq(users.role, role), eq(users.effectiveRole, role)));
  return { userId, all: false, ownerIds: [...new Set([userId, ...members.map((m) => m.id)])] };
}

/** One parameter holding every owner (Drizzle would expand a JS array into one parameter each). */
export function ownedBy(scope: RecordScope, column: SQL | AnyColumn): SQL {
  return sql`${column} = ANY(ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(scope.ownerIds)}::jsonb)::uuid))`;
}

/** The same rule for a row that was already read. A record without an owner is nobody's. */
export const isOwned = (scope: RecordScope, createdBy: string | null): boolean =>
  scope.all || (createdBy !== null && scope.ownerIds.includes(createdBy));

/** Who owns a donor or donation created by this request: the signed-in (or viewed) user. */
export function ownerOf(req: Request): string {
  if (!req.user) throw unauthorized();
  return req.user.id;
}

/** Condition for queries that join `donations`: the donation is in scope. Undefined = no limit. */
export function donationsInScope(scope: RecordScope): SQL | undefined {
  return scope.all ? undefined : ownedBy(scope, donations.createdBy);
}

/** Condition on a column holding a donation id, for queries that do not join `donations`. */
export function donationIdInScope(donationId: SQL | typeof donations.id, scope: RecordScope): SQL | undefined {
  return scope.all
    ? undefined
    : sql`EXISTS (SELECT 1 FROM app.donations sd WHERE sd.id = ${donationId} AND ${ownedBy(scope, sql`sd.created_by`)})`;
}

/** True when the donor's contacts may be shown and the donor changed by this scope. */
export function ownsDonor(createdBy: string | null, scope: RecordScope): boolean {
  return isOwned(scope, createdBy);
}

/** Condition on `donors`: the donor was added by someone in this scope. Undefined = no limit. */
export function donorsOwned(scope: RecordScope): SQL | undefined {
  return scope.all ? undefined : ownedBy(scope, donors.createdBy);
}

/** The records whose owner is found through their donation. */
export type DonationOwned = "donation" | "payment" | "receipt" | "allocation" | "media";

const OWNER_OF: Record<DonationOwned, { label: string; query: (id: string) => SQL }> = {
  donation: { label: "Donation", query: (id) => sql`SELECT d.created_by FROM app.donations d WHERE d.id = ${id}::uuid` },
  payment: {
    label: "Payment",
    query: (id) => sql`SELECT d.created_by FROM app.payments p JOIN app.donations d ON d.id = p.donation_id WHERE p.id = ${id}::uuid`,
  },
  receipt: {
    label: "Receipt",
    query: (id) => sql`SELECT d.created_by FROM app.receipts r JOIN app.donations d ON d.id = r.donation_id WHERE r.id = ${id}::uuid`,
  },
  allocation: {
    label: "Allocation",
    query: (id) =>
      sql`SELECT d.created_by FROM app.donation_allocations a JOIN app.donations d ON d.id = a.donation_id WHERE a.id = ${id}::uuid`,
  },
  media: {
    label: "Photo or video",
    query: (id) => sql`SELECT d.created_by FROM app.donation_media m JOIN app.donations d ON d.id = m.donation_id WHERE m.id = ${id}::uuid`,
  },
};

/**
 * Throws 404 unless the record exists and is in scope. Records that do not exist are left to
 * the service (which answers its own 404), so callers can check before any transaction.
 */
export async function assertInScope(
  scope: RecordScope,
  kind: DonationOwned,
  id: string,
  ex: Executor = db,
): Promise<void> {
  if (scope.all) return;
  const { label, query } = OWNER_OF[kind];
  const [row] = (await ex.execute(query(id))).rows as { created_by: string | null }[];
  if (row && !isOwned(scope, row.created_by)) throw notFound(label);
}

/** A donor may be changed or removed only by someone who sees its contacts (ownsDonor). */
export async function assertOwnsDonor(scope: RecordScope, donorId: string, ex: Executor = db): Promise<void> {
  if (scope.all) return;
  const [row] = await ex.select({ createdBy: donors.createdBy }).from(donors).where(eq(donors.id, donorId)).limit(1);
  if (row && !isOwned(scope, row.createdBy)) throw forbidden("Only the person who added this donor can change or remove it");
}
