import { Router, type RequestHandler } from "express";
import { sql } from "drizzle-orm";
import {
  PERMISSIONS,
  roleCodeParamsSchema,
  roleScopeUpdateSchema,
  type RoleScopeUpdate,
  type RoleSummary,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { audit, withAuditTx } from "../../db/tx";
import { notFound, unprocessable } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { getCatalog, invalidateCatalog } from "../lookups/catalog";

/**
 * Admin → Roles (migration 0043): which records each role sees. Only `roles:manage` (the super
 * admin) may read or change it. Only the data scope is changeable here; the database role may
 * update no other column of app.roles.
 */
async function activeUsersByRole(ex: Executor): Promise<Map<string, number>> {
  const result = await ex.execute<{ role: string; n: number }>(
    sql`SELECT effective_role AS role, count(*)::int AS n FROM app.users WHERE is_active GROUP BY 1`,
  );
  return new Map(result.rows.map((row) => [row.role, row.n]));
}

async function summaries(): Promise<RoleSummary[]> {
  const [catalog, counts] = await Promise.all([getCatalog(), activeUsersByRole(db)]);
  return catalog.roleList.map((role) => ({
    code: role.code,
    label: role.label,
    description: role.description,
    isSuper: role.isSuper,
    mfaRequired: role.mfaRequired,
    dataScope: role.dataScope,
    permissions: PERMISSIONS.filter((p) => role.permissions.has(p)),
    activeUsers: counts.get(role.code) ?? 0,
  }));
}

const list: RequestHandler = async (_req, res) => {
  res.set("Cache-Control", "private, no-store").json(await summaries());
};

const update: RequestHandler = async (req, res) => {
  const { body, params } = input<RoleScopeUpdate, unknown, { code: string }>(req);
  const actor = actorOf(req);
  await withAuditTx(actor, async (tx) => {
    const result = await tx.execute<{ is_super: boolean; data_scope: string }>(
      sql`SELECT is_super, data_scope FROM app.roles WHERE code = ${params.code} FOR UPDATE`,
    );
    const current = result.rows[0];
    if (!current) throw notFound("Role");
    if (current.is_super) {
      throw unprocessable("super-sees-all", "A super admin sees every record", "The super admin role always sees all records.", [
        { path: "dataScope", message: "The super admin role always sees all records" },
      ]);
    }
    if (current.data_scope === body.dataScope) return;
    await tx.execute(sql`UPDATE app.roles SET data_scope = ${body.dataScope} WHERE code = ${params.code}`);
    await audit(tx, {
      action: "ROLE_SCOPE_CHANGED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "roles",
      data: { role: params.code, from: current.data_scope, to: body.dataScope },
    });
  });
  // Other API processes pick the change up within the catalog's few-second cache.
  invalidateCatalog();
  const role = (await summaries()).find((r) => r.code === params.code);
  if (!role) throw notFound("Role");
  res.json(role);
};

/** Mounted at /v1/admin/roles. */
export const rolesRouter = Router();

rolesRouter.get("/", authorize("roles:manage"), validate({}), list);
rolesRouter.patch(
  "/:code",
  authorize("roles:manage"),
  validate({ params: roleCodeParamsSchema, body: roleScopeUpdateSchema }),
  update,
);
