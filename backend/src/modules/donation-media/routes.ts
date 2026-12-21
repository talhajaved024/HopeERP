import { Router, type RequestHandler } from "express";
import {
  idParamsSchema,
  mediaConfirmSchema,
  mediaParamsSchema,
  mediaPresignSchema,
  mediaUpdateSchema,
  type MediaConfirm,
  type MediaPresign,
  type MediaUpdate,
} from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import * as service from "./service";
import { assertInScope, scopeOf } from "../access/scope";

type DonationParams = { id: string };
type MediaParams = { id: string; mediaId: string };

/** Media belongs to its donation: only whoever sees the donation may see or change it. */
const donationInScope = async (req: Parameters<RequestHandler>[0], donationId: string) =>
  assertInScope(await scopeOf(req), "donation", donationId);

const list: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, DonationParams>(req);
  await donationInScope(req, params.id);
  // The signed URLs inside expire; never let anything cache the listing.
  res.set("Cache-Control", "no-store").json(await service.listMedia(params.id));
};

const presign: RequestHandler = async (req, res) => {
  const { body, params } = input<MediaPresign, unknown, DonationParams>(req);
  await donationInScope(req, params.id);
  res.status(201).json(await service.presignUpload(params.id, body));
};

const confirm: RequestHandler = async (req, res) => {
  const { body, params } = input<MediaConfirm, unknown, DonationParams>(req);
  await donationInScope(req, params.id);
  res.status(202).json(await service.confirmUpload(params.id, body, actorOf(req)));
};

const update: RequestHandler = async (req, res) => {
  const { body, params } = input<MediaUpdate, unknown, MediaParams>(req);
  await donationInScope(req, params.id);
  res.json(await service.updateMedia(params.id, params.mediaId, body, actorOf(req)));
};

const remove: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, MediaParams>(req);
  await donationInScope(req, params.id);
  await service.deleteMedia(params.id, params.mediaId, actorOf(req));
  res.status(204).end();
};

/**
 * Mounted at the /v1 root: media lives under its donation. Sharing something with a donor is a
 * change to their donation's record, so it needs `donations:write`.
 */
export const donationMediaRouter = Router();

donationMediaRouter.get("/donations/:id/media", authorize("donors:read"), validate({ params: idParamsSchema }), list);
donationMediaRouter.post(
  "/donations/:id/media/presign",
  authorize("donations:write"),
  validate({ params: idParamsSchema, body: mediaPresignSchema }),
  presign,
);
donationMediaRouter.post(
  "/donations/:id/media/confirm",
  authorize("donations:write"),
  validate({ params: idParamsSchema, body: mediaConfirmSchema }),
  confirm,
);
donationMediaRouter.patch(
  "/donations/:id/media/:mediaId",
  authorize("donations:write"),
  validate({ params: mediaParamsSchema, body: mediaUpdateSchema }),
  update,
);
donationMediaRouter.delete(
  "/donations/:id/media/:mediaId",
  authorize("donations:write", "records:remove"),
  validate({ params: mediaParamsSchema }),
  remove,
);
