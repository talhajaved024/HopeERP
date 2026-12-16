import { Router, type RequestHandler } from "express";
import {
  completionReportPreviewQuerySchema,
  completionReportSchema,
  idParamsSchema,
  type CompletionReportInput,
} from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import * as service from "./service";
import { recordRead } from "../audit/reads";

type ProjectParams = { id: string };

/** Same inert-document policy as the receipt preview: inline styles and data: images only. */
const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox";

const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, ProjectParams>(req);
  res.json(await service.getReport(params.id));
};

const generate: RequestHandler = async (req, res) => {
  const { body, params } = input<CompletionReportInput, unknown, ProjectParams>(req);
  res.status(202).json(await service.generateReport(params.id, body.summary ?? null, actorOf(req)));
};

const download: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, ProjectParams>(req);
  const url = await service.downloadUrl(params.id);
  await recordRead(req, "DOWNLOAD", "completion_reports", params.id, { projectId: params.id });
  res.set("Cache-Control", "no-store").redirect(302, url);
};

const preview: RequestHandler = async (req, res) => {
  const { params, query } = input<unknown, { summary?: string }, ProjectParams>(req);
  const html = await service.previewHtml(params.id, query.summary);
  res.set({ "Content-Security-Policy": PREVIEW_CSP, "Cache-Control": "no-store" }).type("html").send(html);
};

/** Mounted at the /v1 root: the completion report belongs to its project. */
export const reportsRouter = Router();
const path = "/projects/:id/completion-report";

reportsRouter.get(path, authorize("projects:read"), validate({ params: idParamsSchema }), get);
reportsRouter.post(
  path,
  authorize("reports:generate"),
  validate({ params: idParamsSchema, body: completionReportSchema }),
  generate,
);
reportsRouter.get(`${path}/download`, authorize("projects:read"), validate({ params: idParamsSchema }), download);
reportsRouter.get(
  `${path}/preview`,
  authorize("reports:generate"),
  validate({ params: idParamsSchema, query: completionReportPreviewQuerySchema }),
  preview,
);
