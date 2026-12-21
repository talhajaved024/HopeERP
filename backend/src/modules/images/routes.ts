import { Router, type RequestHandler } from "express";
import {
  idParamsSchema,
  imageConfirmSchema,
  imageParamsSchema,
  imagePresignSchema,
  imageUpdateSchema,
  type ImageConfirm,
  type ImagePresign,
  type ImageUpdate,
} from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import * as service from "./service";

type ProjectParams = { id: string };
type ImageParams = { id: string; imageId: string };

const list: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, ProjectParams>(req);
  // The signed URLs inside expire in minutes; never let anything cache the listing.
  res.set("Cache-Control", "no-store").json(await service.listImages(params.id));
};

const presign: RequestHandler = async (req, res) => {
  const { body, params } = input<ImagePresign, unknown, ProjectParams>(req);
  res.status(201).json(await service.presignUpload(params.id, body));
};

const confirm: RequestHandler = async (req, res) => {
  const { body, params } = input<ImageConfirm, unknown, ProjectParams>(req);
  res.status(202).json(await service.confirmUpload(params.id, body, actorOf(req)));
};

const update: RequestHandler = async (req, res) => {
  const { body, params } = input<ImageUpdate, unknown, ImageParams>(req);
  res.json(await service.updateImage(params.id, params.imageId, body, actorOf(req)));
};

const remove: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, ImageParams>(req);
  await service.deleteImage(params.id, params.imageId, actorOf(req));
  res.status(204).end();
};

/** Mounted at the /v1 root: images live under their project. */
export const imagesRouter = Router();

imagesRouter.get("/projects/:id/images", authorize("projects:read"), validate({ params: idParamsSchema }), list);
imagesRouter.post(
  "/projects/:id/images/presign",
  authorize("projects:write"),
  validate({ params: idParamsSchema, body: imagePresignSchema }),
  presign,
);
imagesRouter.post(
  "/projects/:id/images/confirm",
  authorize("projects:write"),
  validate({ params: idParamsSchema, body: imageConfirmSchema }),
  confirm,
);
imagesRouter.patch(
  "/projects/:id/images/:imageId",
  authorize("projects:write"),
  validate({ params: imageParamsSchema, body: imageUpdateSchema }),
  update,
);
imagesRouter.delete(
  "/projects/:id/images/:imageId",
  authorize("projects:write", "records:remove"),
  validate({ params: imageParamsSchema }),
  remove,
);
