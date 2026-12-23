import { Router, type Request, type RequestHandler } from "express";
import {
  familyRejectSchema,
  idParamsSchema,
  imageUpdateSchema,
  projectUploadCreateSchema,
  projectUploadPresignSchema,
  projectVideoParamsSchema,
  reviewListQuerySchema,
  uploadsApproveSchema,
  uploadsRejectSchema,
  type FamilyReject,
  type ImageUpdate,
  type ProjectUploadCreate,
  type ProjectUploadPresign,
  type ReviewListQuery,
  type UploadsApprove,
  type UploadsReject,
} from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { ownerOf } from "../access/scope";
import { hasPermission } from "../lookups/catalog";
import * as families from "./families";
import * as uploads from "./uploads";
import * as videos from "./videos";

type IdParams = { id: string };
type VideoParams = { id: string; videoId: string };
/** Personal data and links that expire: never cached. */
const NO_STORE = ["Cache-Control", "private, no-store"] as const;

const roleOf = (req: Request): string => {
  if (!req.user) throw unauthorized();
  return req.user.role;
};
/** In a super admin's view of someone, the upload belongs to the viewed person and waits as theirs would. */
export const staffUploader = async (req: Request): Promise<uploads.Uploader> => ({
  staffId: ownerOf(req),
  reviews: await hasPermission(roleOf(req), "media:review"),
});

const presign: RequestHandler = async (req, res) => {
  const { body, params } = input<ProjectUploadPresign, unknown, IdParams>(req);
  res.status(201).json(await uploads.presignUpload(params.id, body, await staffUploader(req)));
};
const create: RequestHandler = async (req, res) => {
  const { body, params } = input<ProjectUploadCreate, unknown, IdParams>(req);
  const { upload } = await uploads.createUpload(params.id, body, await staffUploader(req), actorOf(req));
  res.status(201).json(upload);
};
const own: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json({ data: await uploads.listOwn(input<unknown, unknown, IdParams>(req).params.id, await staffUploader(req)) });
};
const withdraw: RequestHandler = async (req, res) => {
  await uploads.withdraw(input<unknown, unknown, IdParams>(req).params.id, await staffUploader(req), actorOf(req));
  res.status(204).end();
};

const list: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await uploads.listUploads(input<unknown, ReviewListQuery>(req).query, roleOf(req)));
};
const approve: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await uploads.approveUploads(input<UploadsApprove>(req).body, actorOf(req), roleOf(req)));
};
const reject: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await uploads.rejectUploads(input<UploadsReject>(req).body, actorOf(req), roleOf(req)));
};

const listFamilies: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await families.listFamilies(input<unknown, ReviewListQuery>(req).query, roleOf(req)));
};
const approveFamily: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await families.approveFamily(input<unknown, unknown, IdParams>(req).params.id, actorOf(req), roleOf(req)));
};
const rejectFamily: RequestHandler = async (req, res) => {
  const { body, params } = input<FamilyReject, unknown, IdParams>(req);
  res.set(...NO_STORE).json(await families.rejectFamily(params.id, body.note, actorOf(req), roleOf(req)));
};

const listVideos: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await videos.listVideos(input<unknown, unknown, IdParams>(req).params.id));
};
const updateVideo: RequestHandler = async (req, res) => {
  const { body, params } = input<ImageUpdate, unknown, VideoParams>(req);
  res.json(await videos.updateVideo(params.id, params.videoId, body, actorOf(req)));
};
const removeVideo: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, VideoParams>(req);
  await videos.deleteVideo(params.id, params.videoId, actorOf(req));
  res.status(204).end();
};

/** Mounted at the /v1 root. */
export const mediaReviewRouter = Router();
const id = validate({ params: idParamsSchema });
const review = () => authorize("media:review");

mediaReviewRouter.post("/projects/:id/uploads/presign", authorize("projects:write"), validate({ params: idParamsSchema, body: projectUploadPresignSchema }), presign);
mediaReviewRouter.post("/projects/:id/uploads", authorize("projects:write"), validate({ params: idParamsSchema, body: projectUploadCreateSchema }), create);
mediaReviewRouter.get("/projects/:id/uploads", authorize("projects:write"), id, own);
mediaReviewRouter.delete("/project-uploads/:id", authorize("projects:write"), id, withdraw);

mediaReviewRouter.get("/project-uploads", review(), validate({ query: reviewListQuerySchema }), list);
mediaReviewRouter.post("/project-uploads/approve", review(), validate({ body: uploadsApproveSchema }), approve);
mediaReviewRouter.post("/project-uploads/reject", review(), validate({ body: uploadsRejectSchema }), reject);

mediaReviewRouter.get("/family-submissions", review(), validate({ query: reviewListQuerySchema }), listFamilies);
mediaReviewRouter.post("/family-submissions/:id/approve", review(), id, approveFamily);
mediaReviewRouter.post("/family-submissions/:id/reject", review(), validate({ params: idParamsSchema, body: familyRejectSchema }), rejectFamily);

mediaReviewRouter.get("/projects/:id/videos", authorize("projects:read"), id, listVideos);
mediaReviewRouter.patch("/projects/:id/videos/:videoId", authorize("projects:write"), validate({ params: projectVideoParamsSchema, body: imageUpdateSchema }), updateVideo);
mediaReviewRouter.delete("/projects/:id/videos/:videoId", authorize("projects:write", "records:remove"), validate({ params: projectVideoParamsSchema }), removeVideo);
