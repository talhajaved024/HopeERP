import type { Request } from "express";
import { audit, withAuditTx } from "../../db/tx";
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
