import { Router, type RequestHandler } from "express";
import {
  exportBodySchema,
  exportParamsSchema,
  type ExportBody,
  type ExportResource,
} from "@hope/shared";
import { forbidden } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { hasPermission } from "../lookups/catalog";
import { limitExport } from "../../middleware/rate-limit";
import { ExportCancelled, exportPermission, streamExport } from "./service";
import { scopeOf } from "../access/scope";

const run: RequestHandler = async (req, res) => {
  const { body, params } = input<ExportBody, unknown, { resource: ExportResource }>(req);
  const actor = actorOf(req);
  // `exports:run` alone is not enough: the caller must also be allowed to list the resource.
  if (!req.user || !(await hasPermission(req.user.role, exportPermission(params.resource)))) throw forbidden();
  // A per-person budget: an export reads a whole list, however long (security assessment SEC-007).
  await limitExport(actor.id);
  try {
    await streamExport(params.resource, body.format, body.filters, actor, await scopeOf(req), res);
  } catch (err) {
    // Once the download has started there is no way to send a problem document.
    if (!res.headersSent) throw err;
    if (err instanceof ExportCancelled) req.log.info({ resource: params.resource }, "export cancelled by the client");
    else req.log.error({ err }, "export failed mid-stream");
    res.destroy();
  }
};

/** Mounted at /v1/exports. */
export const exportsRouter = Router();

exportsRouter.post(
  "/:resource",
  authorize("exports:run"),
  validate({ params: exportParamsSchema, body: exportBodySchema }),
  run,
);
