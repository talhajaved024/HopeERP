import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { IDEMPOTENCY_HEADER, idParamsSchema, projectMessageCreateSchema, type ProjectMessageCreate } from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { ownerOf, scopeOf } from "../access/scope";
import * as service from "./service";

type IdParams = { id: string };
const NO_STORE = ["Cache-Control", "private, no-store"] as const;
const idempotencyHeaders = z.object({ [IDEMPOTENCY_HEADER]: z.uuid("Idempotency-Key header must be a UUID") });

const readerOf = async (req: Request): Promise<service.Reader> => {
  if (!req.user) throw unauthorized();
  return { scope: await scopeOf(req), role: req.user.role };
};
const idOf = (req: Request) => input<unknown, unknown, IdParams>(req).params.id;

const preview: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await service.preview(idOf(req), await readerOf(req)));
};
const create: RequestHandler = async (req, res) => {
  const { body, params, headers } = input<ProjectMessageCreate, unknown, IdParams, z.infer<typeof idempotencyHeaders>>(req);
  const { message, replayed } = await service.createMessage(params.id, body, headers[IDEMPOTENCY_HEADER], actorOf(req), ownerOf(req), await readerOf(req));
  res.status(replayed ? 200 : 201).set(...NO_STORE).json(message);
};
const list: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await service.listMessages(idOf(req), await readerOf(req)));
};
const get: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await service.getMessage(idOf(req), await readerOf(req)));
};
const cancel: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await service.cancelMessage(idOf(req), actorOf(req), await readerOf(req)));
};

/** Mounted at the /v1 root. */
export const projectMessagesRouter = Router();
const id = validate({ params: idParamsSchema });
const message = () => authorize("projects:message");
projectMessagesRouter.get("/projects/:id/whatsapp", message(), id, preview);
projectMessagesRouter.post("/projects/:id/whatsapp", message(), validate({ params: idParamsSchema, headers: idempotencyHeaders, body: projectMessageCreateSchema }), create);
projectMessagesRouter.get("/projects/:id/whatsapp/messages", message(), id, list);
projectMessagesRouter.get("/project-messages/:id", message(), id, get);
projectMessagesRouter.post("/project-messages/:id/cancel", message(), id, cancel);
