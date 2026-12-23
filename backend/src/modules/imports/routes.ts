import { Router, type RequestHandler } from "express";
import {
  idParamsSchema,
  importCommitSchema,
  importUploadBodySchema,
  importUploadQuerySchema,
  type ImportCommit,
} from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import * as service from "./service";

type IdParams = { id: string };

const list: RequestHandler = async (_req, res) => {
  res.json(await service.listImports());
};

/** The body is the CSV itself (`Content-Type: text/csv`, see app.ts), not JSON. */
const upload: RequestHandler = async (req, res) => {
  const { body, query } = input<string, { filename: string }>(req);
  res.status(202).json(await service.uploadSpreadsheet(body, query.filename, actorOf(req)));
};

const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.set("Cache-Control", "private, no-store").json(await service.getImport(params.id));
};

const commit: RequestHandler = async (req, res) => {
  const { body, params } = input<ImportCommit, unknown, IdParams>(req);
  res.status(202).json(await service.requestCommit(params.id, body, actorOf(req)));
};

/** Mounted at /v1/imports. Importing writes donors and money in bulk: administrators only. */
export const importsRouter = Router();
const manage = () => authorize("settings:manage");

importsRouter.get("/", manage(), validate({}), list);
importsRouter.post(
  "/spreadsheet",
  manage(),
  validate({ query: importUploadQuerySchema, body: importUploadBodySchema }),
  upload,
);
importsRouter.get("/:id", manage(), validate({ params: idParamsSchema }), get);
importsRouter.post(
  "/:id/commit",
  manage(),
  validate({ params: idParamsSchema, body: importCommitSchema }),
  commit,
);
