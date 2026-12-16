import { Router, type Request, type RequestHandler } from "express";
import {
  announcementCreateSchema,
  announcementUpdateSchema,
  idParamsSchema,
  type AnnouncementCreate,
  type AnnouncementUpdate,
} from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import * as service from "./service";

type IdParams = { id: string };

/** Whose eyes the answer is for: decides whether a super admin's name is shown. */
function roleOf(req: Request): string {
  if (!req.user) throw unauthorized();
  return req.user.role;
}

const list: RequestHandler = async (req, res) => {
  res.json(await service.listAnnouncements(roleOf(req)));
};

const create: RequestHandler = async (req, res) => {
  const { body } = input<AnnouncementCreate>(req);
  res.status(201).json(await service.createAnnouncement(body, actorOf(req), roleOf(req)));
};

const update: RequestHandler = async (req, res) => {
  const { body, params } = input<AnnouncementUpdate, unknown, IdParams>(req);
  res.json(await service.updateAnnouncement(params.id, body, actorOf(req), roleOf(req)));
};

const withdraw: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json(await service.withdrawAnnouncement(params.id, actorOf(req), roleOf(req)));
};

/**
 * Mounted at /v1/announcements. `announcements:manage` is held by super admins and
 * administrators (migration 0037). Donors read announcements through /v1/donor-portal.
 */
export const announcementsRouter = Router();
const manage = () => authorize("announcements:manage");

announcementsRouter.get("/", manage(), validate({}), list);
announcementsRouter.post("/", manage(), validate({ body: announcementCreateSchema }), create);
announcementsRouter.patch("/:id", manage(), validate({ params: idParamsSchema, body: announcementUpdateSchema }), update);
announcementsRouter.post("/:id/withdraw", manage(), validate({ params: idParamsSchema }), withdraw);
