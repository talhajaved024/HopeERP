import { and, eq, isNull, sql } from "drizzle-orm";
import { DONATION_FORM_CLOSED, DONATION_FORM_PATH, type DonationFormLink } from "@hope/shared";
import { getEnv } from "../../config/env";
import { db, type Executor } from "../../db/client";
import { donationFormLinks, users } from "../../db/tables";
import { withAuditTx, type Actor } from "../../db/tx";
import { decryptField, encryptField, randomToken, sha256 } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { HttpProblem } from "../../lib/problem";
import { hasPermission } from "../lookups/catalog";

/**
 * Each staff member's own link to the donation form (owner's decision, 22 Dec 2026). It can be used any
 * number of times and does not expire: the owner switches it off or replaces it. The token is stored
 * hashed for lookups, and encrypted so the owner can copy the link again.
 */
const mine = (userId: string) => and(eq(donationFormLinks.userId, userId), isNull(donationFormLinks.closedAt));

export async function getLink(userId: string, ex: Executor = db): Promise<DonationFormLink> {
  const [row] = await ex.select().from(donationFormLinks).where(mine(userId)).limit(1);
  if (!row) return { link: null };
  return { link: { url: `${getEnv().portalUrl}${DONATION_FORM_PATH}/${decryptField(row.tokenEnc)}`, createdAt: toIso(row.createdAt) } };
}

const close = (tx: Executor, userId: string) => tx.update(donationFormLinks).set({ closedAt: sql`now()` }).where(mine(userId));

/** A new link; the previous one stops working at once. */
export async function replaceLink(userId: string, actor: Actor): Promise<DonationFormLink> {
  return withAuditTx(actor, async (tx) => {
    // Locked, so two clicks at once close one link each instead of colliding.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
    await close(tx, userId);
    const token = randomToken(16);
    await tx.insert(donationFormLinks).values({ userId, tokenHash: sha256(token), tokenEnc: encryptField(token) });
    return getLink(userId, tx);
  });
}

export async function closeLink(userId: string, actor: Actor): Promise<DonationFormLink> {
  await withAuditTx(actor, (tx) => close(tx, userId));
  return { link: null };
}

/** Who can have a link, and be given what donors send. */
export const mayRecordDonations = async (role: string): Promise<boolean> =>
  (await hasPermission(role, "donors:write")) && (await hasPermission(role, "donations:write"));

export interface OpenLink {
  id: string;
  ownerId: string;
}

/** The link a token opens. The same 404 whatever the reason, so nothing is learned about staff accounts. */
export async function openLink(token: string): Promise<OpenLink> {
  const [row] = await db
    .select({ id: donationFormLinks.id, ownerId: users.id, role: users.effectiveRole })
    .from(donationFormLinks)
    .innerJoin(users, and(eq(users.id, donationFormLinks.userId), eq(users.isActive, true)))
    .where(and(eq(donationFormLinks.tokenHash, sha256(token)), isNull(donationFormLinks.closedAt)))
    .limit(1);
  if (!row || !(await mayRecordDonations(row.role))) {
    throw new HttpProblem({
      status: 404,
      slug: DONATION_FORM_CLOSED,
      title: "This link is no longer active",
      detail: "Ask our representative for a new link.",
    });
  }
  return { id: row.id, ownerId: row.ownerId };
}
