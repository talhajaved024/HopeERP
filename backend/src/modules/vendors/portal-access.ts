import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { DONOR_ACCESS_CODE_MAX_ATTEMPTS, DONOR_ACCESS_CODE_TTL_DAYS, formatAccessCode, type VendorAccessCodeIssued, type VendorPortalAccess } from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { vendorAccessCodes, vendorAccounts, vendors } from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { addDays, toIso } from "../../lib/dates";
import { conflict, notFound } from "../../lib/problem";
import { newCode, staffName, visibleName } from "../donor-access/service";
import { accessCodeLookup } from "../donors/contacts";
import { getCatalog } from "../lookups/catalog";
import { lockAccount, revokeAllSessions } from "../vendor-portal/service";

/** A vendor's sign-in, as managers handle it: give a one-time code, see whether it was used, take access away. */
async function findVendor(ex: Executor, id: string) {
  const [row] = await ex.select({ id: vendors.id, vendorCode: vendors.vendorCode, name: vendors.name, isActive: vendors.isActive }).from(vendors).where(eq(vendors.id, id));
  if (!row) throw notFound("Vendor");
  return row;
}
const unused = (vendorId: string) => and(eq(vendorAccessCodes.vendorId, vendorId), isNull(vendorAccessCodes.usedAt), isNull(vendorAccessCodes.revokedAt));

export async function getAccess(vendorId: string, role: string): Promise<VendorPortalAccess> {
  await findVendor(db, vendorId);
  const [[account], [code], catalog] = await Promise.all([
    db.select().from(vendorAccounts).where(eq(vendorAccounts.vendorId, vendorId)),
    db
      .select({
        createdAt: vendorAccessCodes.createdAt,
        expiresAt: vendorAccessCodes.expiresAt,
        attempts: vendorAccessCodes.attempts,
        createdBy: staffName(sql`${vendorAccessCodes.createdBy}`),
      })
      .from(vendorAccessCodes)
      .where(and(unused(vendorId), gt(vendorAccessCodes.expiresAt, sql`now()`))),
    getCatalog(),
  ]);
  return {
    status: account?.isActive ? "active" : code ? "code_issued" : account ? "inactive" : "none",
    account: account ? { createdAt: toIso(account.createdAt), lastLoginAt: account.lastLoginAt ? toIso(account.lastLoginAt) : null } : null,
    code: code
      ? {
          createdAt: toIso(code.createdAt),
          expiresAt: toIso(code.expiresAt),
          attemptsLeft: Math.max(DONOR_ACCESS_CODE_MAX_ATTEMPTS - code.attempts, 0),
          createdByName: visibleName(code.createdBy, catalog.roles.get(role)?.isSuper ?? false),
        }
      : null,
  };
}

const cancelCodes = (tx: Executor, vendorId: string) => tx.update(vendorAccessCodes).set({ revokedAt: sql`now()` }).where(unused(vendorId));

/**
 * A vendor who is switched off: signed out everywhere, and an unused code no longer works, also when they are switched
 * on again. Their password stays. Runs inside the transaction that switches them off.
 */
export async function endSignIns(tx: Executor, vendorId: string): Promise<void> {
  await cancelCodes(tx, vendorId);
  await lockAccount(tx, vendorId);
  await revokeAllSessions(tx, vendorId);
}

/** A new code, shown once. It cancels an earlier one; the vendor's password keeps working until the code is used. */
export function issueCode(vendorId: string, actor: Actor & { id: string }): Promise<VendorAccessCodeIssued> {
  return withAuditTx(actor, async (tx) => {
    const vendor = await findVendor(tx, vendorId);
    if (!vendor.isActive) throw conflict("This vendor is switched off. Switch the vendor on first.");
    const [account] = await tx.select({ isActive: vendorAccounts.isActive }).from(vendorAccounts).where(eq(vendorAccounts.vendorId, vendorId));
    await cancelCodes(tx, vendorId);
    const code = newCode();
    const expiresAt = addDays(new Date(), DONOR_ACCESS_CODE_TTL_DAYS).toISOString();
    await tx.insert(vendorAccessCodes).values({ vendorId, codeHash: accessCodeLookup(code), expiresAt, createdBy: actor.id });
    const resetsExistingAccount = account?.isActive ?? false;
    await audit(tx, { action: "VENDOR_ACCESS_CODE_ISSUED", actorId: actor.id, ip: actor.ip, tableName: "vendors", recordId: vendorId, data: { resetsExistingAccount } });
    return { vendorCode: vendor.vendorCode, name: vendor.name, code: formatAccessCode(code), expiresAt, resetsExistingAccount };
  });
}

/** Takes the access away: the code stops working and the vendor is signed out. What they sent stays. Idempotent. */
export async function revokeAccess(vendorId: string, actor: Actor): Promise<void> {
  await withAuditTx(actor, async (tx) => {
    await findVendor(tx, vendorId);
    const codes = await cancelCodes(tx, vendorId).returning({ id: vendorAccessCodes.id });
    const closed = await tx
      .update(vendorAccounts)
      .set({ isActive: false, updatedAt: sql`now()` })
      .where(and(eq(vendorAccounts.vendorId, vendorId), eq(vendorAccounts.isActive, true)))
      .returning({ id: vendorAccounts.vendorId });
    await revokeAllSessions(tx, vendorId);
    if (codes.length + closed.length > 0)
      await audit(tx, { action: "VENDOR_ACCESS_REVOKED", actorId: actor.id, ip: actor.ip, tableName: "vendors", recordId: vendorId });
  });
}
