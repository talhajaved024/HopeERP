import { Router, type Request, type RequestHandler } from "express";
import {
  donorLinkRejectSchema,
  donorLinkRequestListQuerySchema,
  idParamsSchema,
  type DonorLinkReject,
  type DonorLinkRequestListQuery,
} from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { assertOwnsDonor, scopeOf } from "../access/scope";
import { hasPermission } from "../lookups/catalog";
import * as service from "./service";

type IdParams = { id: string };

async function readerOf(req: Request): Promise<service.Reader> {
  if (!req.user) throw unauthorized();
  return { role: req.user.role, scope: await scopeOf(req), canWrite: await hasPermission(req.user.role, "donors:write") };
}

const getAccess: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.set("Cache-Control", "no-store").json(await service.getPortalAccess(params.id, await readerOf(req)));
};

const issueCode: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await assertOwnsDonor(await scopeOf(req), params.id);
  // The code is shown once: never cache this answer anywhere.
  res.status(201).set("Cache-Control", "no-store").json(await service.issueCode(params.id, actorOf(req)));
};

const revokeCode: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await assertOwnsDonor(await scopeOf(req), params.id);
  await service.revokeCode(params.id, actorOf(req));
  res.status(204).end();
};

const listRequests: RequestHandler = async (req, res) => {
  const { query } = input<unknown, DonorLinkRequestListQuery>(req);
  res.set("Cache-Control", "no-store").json(await service.listRequests(query, await readerOf(req)));
};

const confirm: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json(await service.confirmRequest(params.id, actorOf(req), await readerOf(req)));
};

const reject: RequestHandler = async (req, res) => {
  const { params, body } = input<DonorLinkReject, unknown, IdParams>(req);
  res.json(await service.rejectRequest(params.id, body.note, actorOf(req), await readerOf(req)));
};

const id = () => validate({ params: idParamsSchema });

/** Mounted at /v1/donors (beside the donor routes): a donor record's portal access. */
export const donorPortalAccessRouter = Router();
donorPortalAccessRouter.get("/:id/portal-access", authorize("donors:read"), id(), getAccess);
donorPortalAccessRouter.post("/:id/portal-access/code", authorize("donors:write"), id(), issueCode);
donorPortalAccessRouter.post("/:id/portal-access/code/revoke", authorize("donors:write"), id(), revokeCode);

/** Mounted at /v1/donor-link-requests: donor accounts waiting to be linked to a staff-added record. */
export const donorLinkRequestsRouter = Router();
donorLinkRequestsRouter.get("/", authorize("donors:write"), validate({ query: donorLinkRequestListQuerySchema }), listRequests);
donorLinkRequestsRouter.post("/:id/confirm", authorize("donors:write"), id(), confirm);
donorLinkRequestsRouter.post("/:id/reject", authorize("donors:write"), validate({ params: idParamsSchema, body: donorLinkRejectSchema }), reject);
