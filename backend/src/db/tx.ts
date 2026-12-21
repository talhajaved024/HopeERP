import { isIP } from "node:net";
import { sql } from "drizzle-orm";
import { db, type Executor, type Tx } from "./client";
import { auditLog } from "./tables";

/** Who is performing a write. `id` is null only for system actions (seed, anonymous auth events). */
export interface Actor {
  id: string | null;
  ip: string | null;
  /** The user whose portal a super user is acting in (stored in `audit_log.on_behalf_of`). */
  onBehalfOf?: string | null;
}

export const SYSTEM_ACTOR: Actor = { id: null, ip: null };

/** The address, or "" when it is not one (a forwarded header can hold anything). */
export function cleanIp(ip: string | null): string {
  return ip && isIP(ip) !== 0 ? ip : "";
}

/**
 * Every write transaction goes through here: it first sets the transaction-local
 * `app.user_id` / `app.client_ip` settings the audit trigger reads. Transaction-local
 * (`set_config(..., true)`) because production uses PgBouncer transaction pooling.
 */
export function withAuditTx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.user_id', ${actor.id ?? ""}, true),
                 set_config('app.client_ip', ${cleanIp(actor.ip)}, true),
                 set_config('app.on_behalf_of', ${actor.onBehalfOf ?? ""}, true)`,
    );
    return fn(tx);
  });
}

export interface AuditEvent {
  action: string;
  actorId: string | null;
  ip: string | null;
  tableName?: string;
  recordId?: string;
  data?: Record<string, unknown>;
}

/** Explicit audit entry for events the row triggers cannot express (logins, reversal reasons…). */
export async function audit(executor: Executor, event: AuditEvent): Promise<void> {
  await executor.insert(auditLog).values({
    action: event.action,
    actorId: event.actorId,
    ipAddress: cleanIp(event.ip) || null,
    tableName: event.tableName ?? null,
    recordId: event.recordId ?? null,
    newData: event.data ?? null,
  });
}
