import { eq, sql, type SQL } from "drizzle-orm";
import type { Request } from "express";
import { db, type Executor } from "../../db/client";
import { donations, donors } from "../../db/tables";
import { forbidden, notFound, unauthorized } from "../../lib/problem";
import { dataScopeOf } from "../lookups/catalog";

/**
 * Which records a request may see (owner's rule, 4 Dec 2026; migration 0043).
 *
 * A role sees either every record or only what its users added:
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
}

export async function scopeOf(req: Request): Promise<RecordScope> {
  if (!req.user) throw unauthorized();
  return { userId: req.user.id, all: (await dataScopeOf(req.user.role)) === "all" };
}

/** Who owns a donor or donation created by this request: the signed-in (or viewed) user. */
export function ownerOf(req: Request): string {
  if (!req.user) throw unauthorized();
  return req.user.id;
}

/** Condition for queries that join `donations`: the donation is in scope. Undefined = no limit. */
export function donationsInScope(scope: RecordScope): SQL | undefined {
  return scope.all ? undefined : eq(donations.createdBy, scope.userId);
}

/** Condition on a column holding a donation id, for queries that do not join `donations`. */
export function donationIdInScope(donationId: SQL | typeof donations.id, scope: RecordScope): SQL | undefined {
  return scope.all
    ? undefined
    : sql`EXISTS (SELECT 1 FROM app.donations sd WHERE sd.id = ${donationId} AND sd.created_by = ${scope.userId}::uuid)`;
}

/** True when the donor's contacts may be shown and the donor changed by this scope. */
export function ownsDonor(createdBy: string | null, scope: RecordScope): boolean {
  return scope.all || (createdBy !== null && createdBy === scope.userId);
}

/** Condition on `donors`: the donor was added by this scope's user. Undefined = no limit. */
export function donorsOwned(scope: RecordScope): SQL | undefined {
  return scope.all ? undefined : eq(donors.createdBy, scope.userId);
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
  if (row && row.created_by !== scope.userId) throw notFound(label);
}

/** A donor may be changed or removed only by whoever added it (or a role that sees all). */
export async function assertOwnsDonor(scope: RecordScope, donorId: string, ex: Executor = db): Promise<void> {
  if (scope.all) return;
  const [row] = await ex.select({ createdBy: donors.createdBy }).from(donors).where(eq(donors.id, donorId)).limit(1);
  if (row && row.createdBy !== scope.userId) throw forbidden("Only the person who added this donor can change or remove it");
}
