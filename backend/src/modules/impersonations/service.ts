import { sql, type SQL } from "drizzle-orm";
import type { UserRole } from "@hope/shared";
import { db } from "../../db/client";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { logger } from "../../lib/logger";
import { forbidden } from "../../lib/problem";
import { isSuperRole } from "../lookups/catalog";

/**
 * An open view tab checks in every minute (the banner) and every request through the view
 * refreshes `last_seen_at`. A view not seen for this long is treated as closed: it is refused,
 * and the maintenance sweep records its end.
 */
export const VIEW_IDLE_LIMIT = "3 minutes";
export const SWEEP_EVERY_MS = 60_000;

/** The role holds `users:manage`. */
const managesUsers = (role: SQL) =>
  sql`EXISTS (SELECT 1 FROM app.role_permissions p WHERE p.role_code = ${role} AND p.permission = 'users:manage')`;
const superRole = (role: SQL) => sql`EXISTS (SELECT 1 FROM app.roles r WHERE r.code = ${role} AND r.is_super)`;
/** The role sees every record (migration 0043), not only what its users added. */
const seesAllRecords = (role: SQL) => sql`EXISTS (SELECT 1 FROM app.roles r WHERE r.code = ${role} AND r.data_scope = 'all')`;

/** The administrator is still active, still manages users, and their session is still live. */
function liveParent(actorId: SQL, familyId: SQL) {
  return sql`EXISTS (SELECT 1 FROM app.users a JOIN app.refresh_sessions s ON s.user_id = a.id
    WHERE a.id = ${actorId} AND a.is_active AND ${managesUsers(sql`a.effective_role`)}
      AND s.family_id = ${familyId} AND s.revoked_at IS NULL AND s.expires_at > now())`;
}

/**
 * Who may be viewed, re-checked on every request:
 *  - a super admin: any active user, read and write;
 *  - anyone else who manages users AND whose role sees all records: only users who neither manage
 *    users nor are super admins, read only. A role that sees only its own records may not view
 *    anyone's portal: the view would show records its own screens hide (owner's rule, 4 Dec 2026).
 * A write view stops working the moment its owner is no longer a super admin.
 */
function mayView(actorId: SQL, target: { role: SQL }, canWrite: SQL) {
  const actorRole = sql`(SELECT a.effective_role FROM app.users a WHERE a.id = ${actorId})`;
  return sql`(${superRole(actorRole)} OR (NOT ${canWrite} AND ${seesAllRecords(actorRole)}
    AND NOT ${managesUsers(target.role)} AND NOT ${superRole(target.role)}))`;
}

function requireVerifiedSession(auth: Express.AuthUser) {
  if (auth.viewAs || !auth.mfa) throw forbidden();
}

export interface ImpersonationGrant {
  id: string;
  canWrite: boolean;
}

export async function start(auth: Express.AuthUser, target: string, actor: Actor): Promise<ImpersonationGrant> {
  requireVerifiedSession(auth);
  const canWrite = await isSuperRole(auth.role);
  return withAuditTx(actor, async (tx) => {
    const result = await tx.execute<{ id: string }>(sql`
      INSERT INTO app.impersonations(actor_id, family_id, target_id, can_write)
      SELECT ${auth.id}, ${auth.sid}, u.id, ${canWrite} FROM app.users u WHERE u.id = ${target}
        AND u.id <> ${auth.id} AND u.is_active AND ${liveParent(sql`${auth.id}`, sql`${auth.sid}`)}
        AND ${mayView(sql`${auth.id}`, { role: sql`u.effective_role` }, sql`${canWrite}`)}
      RETURNING id`);
    const grant = result.rows[0];
    if (!grant) throw forbidden(canWrite ? undefined : "You can only view the portal of users who do not manage users, and only when your role sees all records.");
    await audit(tx, { action: "IMPERSONATION_STARTED", actorId: auth.id, ip: actor.ip,
      tableName: "impersonations", recordId: grant.id, data: { targetId: target, canWrite } });
    return { id: grant.id, canWrite };
  });
}

/**
 * Turns the administrator's session into the viewed user's for one request, and records that
 * the view is still in use. Refused once the view ended, expired, went idle, or lost its rights.
 */
export async function resolve(auth: Express.AuthUser, id: string): Promise<Express.AuthUser> {
  requireVerifiedSession(auth);
  const result = await db.execute<{ id: string; role: UserRole; expires_at: Date | string; can_write: boolean }>(sql`
    UPDATE app.impersonations i SET last_seen_at = now()
    FROM app.users u
    WHERE i.id = ${id} AND u.id = i.target_id AND i.actor_id = ${auth.id} AND i.family_id = ${auth.sid}
      AND i.ended_at IS NULL AND i.expires_at > now() AND i.last_seen_at > now() - ${VIEW_IDLE_LIMIT}::interval
      AND u.is_active AND ${liveParent(sql`${auth.id}`, sql`${auth.sid}`)}
      AND ${mayView(sql`${auth.id}`, { role: sql`u.effective_role` }, sql`i.can_write`)}
    RETURNING u.id, u.effective_role AS role, i.expires_at, i.can_write`);
  const target = result.rows[0];
  if (!target) throw forbidden("This impersonation session has ended.");
  return { id: target.id, role: target.role, sid: id, mfa: auth.mfa,
    viewAs: { id, expiresAt: new Date(target.expires_at).toISOString(), canWrite: target.can_write, actorId: auth.id } };
}

export async function end(auth: Express.AuthUser, id: string, actor: Actor) {
  requireVerifiedSession(auth);
  await withAuditTx(actor, async (tx) => {
    const result = await tx.execute<{ target_id: string }>(sql`
      UPDATE app.impersonations SET ended_at = now(), end_reason = 'ended' WHERE id = ${id}
        AND actor_id = ${auth.id} AND family_id = ${auth.sid} AND ended_at IS NULL RETURNING target_id`);
    const row = result.rows[0];
    if (row) await audit(tx, { action: "IMPERSONATION_ENDED", actorId: auth.id, ip: actor.ip,
      tableName: "impersonations", recordId: id, data: { targetId: row.target_id, reason: "ended" } });
  });
}

/**
 * Maintenance: records the end of every view that stopped without "End impersonation" — the tab
 * was closed (ended_at = last time it was seen), the 15 minutes ran out (= expires_at), or the
 * administrator's session/rights or the viewed account changed (= now). One audit entry each,
 * under the administrator who owned the view.
 */
export async function sweepImpersonations(): Promise<{ ended: number }> {
  const result = await db.execute<{ id: string }>(sql`
    WITH stopped AS (
      SELECT i.id,
        CASE
          WHEN i.last_seen_at + ${VIEW_IDLE_LIMIT}::interval < LEAST(i.expires_at, now()) THEN 'closed'
          WHEN i.expires_at <= now() THEN 'expired'
          ELSE 'revoked'
        END AS reason
      FROM app.impersonations i JOIN app.users u ON u.id = i.target_id
      WHERE i.ended_at IS NULL AND (
        i.expires_at <= now()
        OR i.last_seen_at <= now() - ${VIEW_IDLE_LIMIT}::interval
        OR NOT u.is_active
        OR NOT ${liveParent(sql`i.actor_id`, sql`i.family_id`)}
        OR NOT ${mayView(sql`i.actor_id`, { role: sql`u.effective_role` }, sql`i.can_write`)})
      FOR UPDATE OF i SKIP LOCKED
    ), ended AS (
      UPDATE app.impersonations i
      SET end_reason = s.reason,
          ended_at = CASE s.reason WHEN 'closed' THEN i.last_seen_at WHEN 'expired' THEN i.expires_at ELSE now() END
      FROM stopped s WHERE i.id = s.id
      RETURNING i.id, i.actor_id, i.target_id, i.end_reason
    )
    INSERT INTO app.audit_log (action, actor_id, table_name, record_id, new_data)
    SELECT 'IMPERSONATION_ENDED', actor_id, 'impersonations', id,
           jsonb_build_object('targetId', target_id, 'reason', end_reason)
    FROM ended
    RETURNING record_id AS id`);
  if (result.rows.length > 0) logger.info({ ended: result.rows.length }, "impersonation views closed");
  return { ended: result.rows.length };
}
