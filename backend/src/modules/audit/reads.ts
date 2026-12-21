import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { Request } from "express";
import { db } from "../../db/client";
import { auditLog } from "../../db/tables";
import { audit, cleanIp, withAuditTx } from "../../db/tx";
import { actorOf } from "../../middleware/actor";

/** What is recorded when someone looks at personal or financial data (writes are audited by triggers). */
export type ReadAction = "VIEW" | "DOWNLOAD";

/**
 * Appends a read to the audit log: who (the real person — inside an impersonation view, the
 * administrator, with the viewed user as `on_behalf_of`), from where, which record. Awaited
 * before the response is sent, so a read that is served is always on record. Exports are
 * recorded separately (EXPORT_RUN).
 */
export async function recordRead(
  req: Request,
  action: ReadAction,
  tableName: string,
  recordId: string,
  data?: Record<string, unknown>,
): Promise<void> {
  const actor = actorOf(req);
  await withAuditTx(actor, (tx) =>
    audit(tx, { action, actorId: actor.id, ip: actor.ip, tableName, recordId, ...(data ? { data } : {}) }),
  );
}

/**
 * For a screen that has to reload itself while it stays open (its image links expire): the same
 * person viewing the same record from the same address is recorded once per 30 minutes, so the
 * log shows visits rather than reloads. A screen left open is recorded again every 30 minutes.
 */
export async function recordVisit(req: Request, tableName: string, recordId: string): Promise<void> {
  const actor = actorOf(req);
  const ip = cleanIp(actor.ip);
  const [recent] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.tableName, tableName),
        eq(auditLog.recordId, recordId),
        eq(auditLog.action, "VIEW"),
        eq(auditLog.actorId, actor.id),
        ip ? eq(auditLog.ipAddress, ip) : isNull(auditLog.ipAddress),
        gt(auditLog.occurredAt, sql`now() - interval '30 minutes'`),
      ),
    )
    .limit(1);
  if (!recent) await recordRead(req, "VIEW", tableName, recordId);
}
