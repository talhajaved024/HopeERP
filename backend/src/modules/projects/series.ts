import { Router, type RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  projectSeriesParamsSchema,
  projectSeriesUpdateSchema,
  type ProjectSeries,
  type ProjectSeriesInfo,
  type ProjectSeriesUpdate,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { audit, withAuditTx } from "../../db/tx";
import { notFound, validationFailed } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";

/** The year printed in a serial is the club's (Pakistan), not the server's. */
const thisYear = sql`extract(year FROM now() AT TIME ZONE 'Asia/Karachi')::int`;

/** Takes the next number of a series. The row stays locked until the transaction ends, so numbers have no gaps or repeats. */
export async function takeSerial(ex: Executor, series: ProjectSeries): Promise<{ no: number; year: number }> {
  const [row] = (
    await ex.execute<{ no: number; year: number }>(sql`
      UPDATE app.project_series SET last_number = last_number + 1 WHERE code = ${series} AND last_number IS NOT NULL
      RETURNING last_number AS no, ${thisYear} AS year`)
  ).rows;
  if (!row) {
    throw validationFailed([
      { path: "projectType", message: `The F${series} serials have no starting number yet. An administrator enters the last number used in Admin → Lookups.` },
    ]);
  }
  return row;
}

async function listSeries(ex: Executor): Promise<ProjectSeriesInfo[]> {
  const result = await ex.execute<{ code: ProjectSeries; last_number: number | null; highest: number | null; next: string | null }>(sql`
    SELECT s.code, s.last_number,
           (SELECT max(p.serial_no) FROM app.projects p WHERE p.serial_series = s.code) AS highest,
           app.project_serial(s.code, 0, s.last_number + 1, ${thisYear}) AS next
    FROM app.project_series s ORDER BY s.sort_order`);
  return result.rows.map((r) => ({ code: r.code, prefix: `F${r.code}`, lastNumber: r.last_number, highestUsed: r.highest, nextSerial: r.next }));
}

const list: RequestHandler = async (_req, res) => {
  res.json({ data: await listSeries(db) });
};

/** Moves a series to the club's own count. Never below a number a project already has. */
const update: RequestHandler = async (req, res) => {
  const { params, body } = input<ProjectSeriesUpdate, unknown, { code: ProjectSeries }>(req);
  const actor = actorOf(req);
  const saved = await withAuditTx(actor, async (tx) => {
    // Locks out a project being created in this series at the same moment.
    await tx.execute(sql`SELECT 1 FROM app.project_series WHERE code = ${params.code} FOR UPDATE`);
    const current = (await listSeries(tx)).find((s) => s.code === params.code);
    if (!current) throw notFound("Series");
    if (current.highestUsed !== null && body.lastNumber < current.highestUsed) {
      throw validationFailed([{ path: "lastNumber", message: `A project already has number ${current.highestUsed}. Enter that number or a higher one.` }]);
    }
    await tx.execute(sql`UPDATE app.project_series SET last_number = ${body.lastNumber} WHERE code = ${params.code}`);
    await audit(tx, {
      action: "PROJECT_SERIES_SET",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "project_series",
      data: { series: current.prefix, from: current.lastNumber, to: body.lastNumber },
    });
    return (await listSeries(tx)).find((s) => s.code === params.code);
  });
  res.json(saved);
};

/** Mounted at /v1/admin/project-series, beside Admin → Lookups. */
export const projectSeriesRouter = Router();
projectSeriesRouter.get("/", authorize("settings:manage"), validate({ query: z.object({}) }), list);
projectSeriesRouter.patch("/:code", authorize("settings:manage"), validate({ params: projectSeriesParamsSchema, body: projectSeriesUpdateSchema }), update);
