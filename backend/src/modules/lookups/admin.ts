import { Router, type RequestHandler } from "express";
import { sql, type SQL } from "drizzle-orm";
import {
  LOOKUP_LABEL_MAX,
  lookupCodeFrom,
  lookupItemCreateSchema,
  lookupItemParamsSchema,
  lookupItemUpdateSchema,
  lookupListParamsSchema,
  serialSeriesFor,
  type LookupItem,
  type LookupItemCreate,
  type LookupItemUpdate,
  type LookupList,
  type ProjectSeries,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { conflict, notFound, validationFailed } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { invalidateCatalog } from "./catalog";

/**
 * Admin → Lookups: the lists an administrator manages (migration 0032). Entries are added,
 * renamed, reordered and switched off; never deleted, because records refer to them.
 * The table for each list comes from this fixed map, never from the request.
 */
const TABLES: Record<LookupList, { table: string; hasBankDetails: boolean }> = {
  project_names: { table: "project_names", hasBankDetails: false },
  project_types: { table: "project_types", hasBankDetails: false },
  donation_sources: { table: "donation_sources", hasBankDetails: false },
  payment_methods: { table: "payment_methods", hasBankDetails: true },
};

const tableOf = (list: LookupList) => sql`app.${sql.identifier(TABLES[list].table)}`;

interface Row extends Record<string, unknown> {
  code: string;
  label: string;
  sort_order: number;
  is_active: boolean;
  bank_name: string | null;
  account_title: string | null;
  account_number: string | null;
  details: string | null;
  project_code: string | null;
  serial_series: ProjectSeries | null;
}

/** Columns a list does not have answer NULL, so every list has one shape. */
function columns(list: LookupList): SQL {
  const bank = TABLES[list].hasBankDetails
    ? sql`bank_name, account_title, account_number, details`
    : sql`NULL::text AS bank_name, NULL::text AS account_title, NULL::text AS account_number, NULL::text AS details`;
  const project = list === "project_types" ? sql`project_code, serial_series` : sql`NULL::text AS project_code, NULL::text AS serial_series`;
  return sql`code, label, sort_order, is_active, ${bank}, ${project}`;
}

const toItem = (row: Row): LookupItem => ({
  code: row.code,
  label: row.label,
  sortOrder: row.sort_order,
  isActive: row.is_active,
  bankName: row.bank_name,
  accountTitle: row.account_title,
  accountNumber: row.account_number,
  details: row.details,
  projectCode: row.project_code,
  serialSeries: row.serial_series,
});

function checkLabel(list: LookupList, label: string): void {
  const max = LOOKUP_LABEL_MAX[list];
  if (label.length > max) throw validationFailed([{ path: "label", message: `Use at most ${max} characters` }]);
}

/** Entries that must not share a name: a project's own types, or the whole of any other list. */
const siblings = (list: LookupList, projectCode: string | null): SQL =>
  list === "project_types" ? sql`project_code IS NOT DISTINCT FROM ${projectCode}::text` : sql`true`;

async function labelTaken(ex: Executor, list: LookupList, label: string, projectCode: string | null, exceptCode?: string): Promise<boolean> {
  const result = await ex.execute(
    sql`SELECT 1 FROM ${tableOf(list)} WHERE lower(label) = lower(${label}) AND code <> ${exceptCode ?? ""} AND ${siblings(list, projectCode)} LIMIT 1`,
  );
  return result.rows.length > 0;
}

const duplicate = () => conflict("An entry with this name already exists", [{ path: "label", message: "This name is already in the list" }]);

/** A type belongs to a project that exists. Switched-off projects count: their types can be prepared. */
async function assertProject(ex: Executor, projectCode: string | undefined): Promise<string> {
  const found = projectCode
    ? (await ex.execute(sql`SELECT 1 FROM app.project_names WHERE code = ${projectCode}`)).rows.length > 0
    : false;
  if (!projectCode || !found) throw validationFailed([{ path: "projectCode", message: "Choose the project this type belongs to" }]);
  return projectCode;
}

const nextPosition = (list: LookupList, projectCode: string | null) =>
  sql`(SELECT COALESCE(max(sort_order), -1) + 1 FROM ${tableOf(list)} WHERE ${siblings(list, projectCode)})`;

export async function listItems(list: LookupList): Promise<{ data: LookupItem[] }> {
  const result = await db.execute<Row>(sql`SELECT ${columns(list)} FROM ${tableOf(list)} ORDER BY sort_order, lower(label)`);
  return { data: result.rows.map(toItem) };
}

export function createItem(list: LookupList, body: LookupItemCreate, actor: Actor): Promise<LookupItem> {
  checkLabel(list, body.label);
  return withAuditTx(actor, async (tx) => {
    const projectCode = list === "project_types" ? await assertProject(tx, body.projectCode) : null;
    if (await labelTaken(tx, list, body.label, projectCode)) throw duplicate();

    // A short name that is free: "water", then "water_2", "water_3"…
    const base = lookupCodeFrom(body.label);
    const taken = new Set(
      (await tx.execute<{ code: string }>(sql`SELECT code FROM ${tableOf(list)} WHERE code = ${base} OR code LIKE ${`${base}\\_%`}`)).rows.map((r) => r.code),
    );
    let code = base;
    for (let n = 2; taken.has(code); n++) code = `${base.slice(0, 36)}_${n}`;

    const next = nextPosition(list, projectCode);
    const inserted = TABLES[list].hasBankDetails
      ? await tx.execute<Row>(sql`
          INSERT INTO ${tableOf(list)} (code, label, sort_order, bank_name, account_title, account_number, details)
          VALUES (${code}, ${body.label}, ${next}, ${body.bankName ?? null}, ${body.accountTitle ?? null}, ${body.accountNumber ?? null}, ${body.details ?? null})
          RETURNING ${columns(list)}`)
      : list === "project_types"
        ? await tx.execute<Row>(sql`
          INSERT INTO ${tableOf(list)} (code, label, sort_order, project_code, serial_series)
          VALUES (${code}, ${body.label}, ${next}, ${projectCode}, ${body.serialSeries === undefined ? serialSeriesFor(body.label) : body.serialSeries})
          RETURNING ${columns(list)}`)
        : await tx.execute<Row>(sql`
          INSERT INTO ${tableOf(list)} (code, label, sort_order) VALUES (${code}, ${body.label}, ${next})
          RETURNING ${columns(list)}`);
    const row = inserted.rows[0];
    if (!row) throw new Error("Lookup insert returned no row");
    await audit(tx, { action: "LOOKUP_ADDED", actorId: actor.id, ip: actor.ip, tableName: TABLES[list].table, data: { code, label: body.label, ...(projectCode ? { projectCode } : {}) } });
    return toItem(row);
  });
}

export function updateItem(list: LookupList, code: string, patch: LookupItemUpdate, actor: Actor): Promise<LookupItem> {
  if (patch.label !== undefined) checkLabel(list, patch.label);
  return withAuditTx(actor, async (tx) => {
    const current = (await tx.execute<Row>(sql`SELECT ${columns(list)} FROM ${tableOf(list)} WHERE code = ${code} FOR UPDATE`)).rows[0];
    if (!current) throw notFound("Lookup entry");
    const moved = list === "project_types" && patch.projectCode !== undefined && patch.projectCode !== current.project_code;
    const projectCode = moved ? await assertProject(tx, patch.projectCode) : current.project_code;
    if ((moved || patch.label !== undefined) && (await labelTaken(tx, list, patch.label ?? current.label, projectCode, code))) throw duplicate();

    const sets: SQL[] = [];
    if (patch.label !== undefined) sets.push(sql`label = ${patch.label}`);
    if (patch.isActive !== undefined) sets.push(sql`is_active = ${patch.isActive}`);
    // A type that moves goes to the end of its new project's list.
    if (moved) sets.push(sql`project_code = ${projectCode}`);
    if (list === "project_types" && patch.serialSeries !== undefined) sets.push(sql`serial_series = ${patch.serialSeries}`);
    if (patch.sortOrder !== undefined) sets.push(sql`sort_order = ${patch.sortOrder}`);
    else if (moved) sets.push(sql`sort_order = ${nextPosition(list, projectCode)}`);
    if (TABLES[list].hasBankDetails) {
      if (patch.bankName !== undefined) sets.push(sql`bank_name = ${patch.bankName}`);
      if (patch.accountTitle !== undefined) sets.push(sql`account_title = ${patch.accountTitle}`);
      if (patch.accountNumber !== undefined) sets.push(sql`account_number = ${patch.accountNumber}`);
      if (patch.details !== undefined) sets.push(sql`details = ${patch.details}`);
    }
    if (sets.length === 0) return toItem(current);

    const updated = (await tx.execute<Row>(sql`UPDATE ${tableOf(list)} SET ${sql.join(sets, sql`, `)} WHERE code = ${code} RETURNING ${columns(list)}`)).rows[0];
    if (!updated) throw new Error("Lookup update returned no row");
    // What changed, by name. An account number is recorded as "changed", never as its value.
    const changed = Object.keys(patch).filter((key) => patch[key as keyof LookupItemUpdate] !== undefined);
    await audit(tx, {
      action: "LOOKUP_CHANGED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: TABLES[list].table,
      data: { code, label: updated.label, changed, ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}), ...(moved ? { projectCode } : {}), ...(patch.serialSeries !== undefined ? { serialSeries: updated.serial_series } : {}) },
    });
    return toItem(updated);
  });
}

// ---------- Routes ------------------------------------------------------

type ListParams = { list: LookupList };
type ItemParams = { list: LookupList; code: string };

const list: RequestHandler = async (req, res) => {
  res.json(await listItems(input<unknown, unknown, ListParams>(req).params.list));
};

const create: RequestHandler = async (req, res) => {
  const { body, params } = input<LookupItemCreate, unknown, ListParams>(req);
  const item = await createItem(params.list, body, actorOf(req));
  invalidateCatalog();
  res.status(201).json(item);
};

const update: RequestHandler = async (req, res) => {
  const { body, params } = input<LookupItemUpdate, unknown, ItemParams>(req);
  const item = await updateItem(params.list, params.code, body, actorOf(req));
  invalidateCatalog();
  res.json(item);
};

/** Mounted at /v1/admin/lookups. Administrators only: these lists shape every form. */
export const adminLookupsRouter = Router();
const manage = () => authorize("settings:manage");

adminLookupsRouter.get("/:list", manage(), validate({ params: lookupListParamsSchema }), list);
adminLookupsRouter.post("/:list", manage(), validate({ params: lookupListParamsSchema, body: lookupItemCreateSchema }), create);
adminLookupsRouter.patch("/:list/:code", manage(), validate({ params: lookupItemParamsSchema, body: lookupItemUpdateSchema }), update);
