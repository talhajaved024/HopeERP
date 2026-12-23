import { Router, type RequestHandler } from "express";
import { z } from "zod";
import {
  IDEMPOTENCY_HEADER,
  idParamsSchema,
  vendorCreateSchema,
  vendorImagePresignSchema,
  vendorListQuerySchema,
  vendorUpdateSchema,
  type VendorCreate,
  type VendorImagePresign,
  type VendorListQuery,
  type VendorUpdate,
} from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, optionalIdempotencyHeader, validate } from "../../middleware/validate";
import { recordVisit } from "../audit/reads";
import { presignImage } from "./images";
import * as access from "./portal-access";
import * as service from "./service";

type IdParams = { id: string };
/** Personal data and links that expire: never cached. */
const NO_STORE = ["Cache-Control", "private, no-store"] as const;

const options: RequestHandler = async (_req, res) => {
  res.json(await service.vendorOptions());
};
const list: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await service.listVendors(input<unknown, VendorListQuery>(req).query));
};
const get: RequestHandler = async (req, res) => {
  const vendor = await service.getVendor(input<unknown, unknown, IdParams>(req).params.id);
  await recordVisit(req, "vendors", vendor.id);
  res.set(...NO_STORE).json(vendor);
};
const presign: RequestHandler = async (req, res) => {
  res.status(201).json(await presignImage(input<VendorImagePresign>(req).body));
};
const create: RequestHandler = async (req, res) => {
  const { body, headers } = input<VendorCreate, unknown, unknown, { [IDEMPOTENCY_HEADER]?: string }>(req);
  const { vendor, replayed } = await service.createVendor(body, actorOf(req), headers[IDEMPOTENCY_HEADER]);
  res.status(replayed ? 200 : 201).set(...NO_STORE).json(vendor);
};
const update: RequestHandler = async (req, res) => {
  const { body, params } = input<VendorUpdate, unknown, IdParams>(req);
  res.set(...NO_STORE).json(await service.updateVendor(params.id, body, actorOf(req)));
};

const getAccess: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await access.getAccess(input<unknown, unknown, IdParams>(req).params.id, req.user?.role ?? ""));
};
const issueCode: RequestHandler = async (req, res) => {
  // The code is shown once: never cache this answer anywhere.
  res.status(201).set(...NO_STORE).json(await access.issueCode(input<unknown, unknown, IdParams>(req).params.id, actorOf(req)));
};
const revokeAccess: RequestHandler = async (req, res) => {
  await access.revokeAccess(input<unknown, unknown, IdParams>(req).params.id, actorOf(req));
  res.status(204).end();
};

/** Mounted at /v1/vendors. Only `/options` (name and ID) is open beyond `vendors:manage`. */
export const vendorsRouter = Router();
const manage = () => authorize("vendors:manage");

vendorsRouter.get("/options", authorize("projects:read"), validate({ query: z.object({}) }), options);
vendorsRouter.get("/", manage(), validate({ query: vendorListQuerySchema }), list);
vendorsRouter.post("/image-uploads", manage(), validate({ body: vendorImagePresignSchema }), presign);
vendorsRouter.post("/", manage(), validate({ headers: optionalIdempotencyHeader, body: vendorCreateSchema }), create);
vendorsRouter.get("/:id", manage(), validate({ params: idParamsSchema }), get);
vendorsRouter.patch("/:id", manage(), validate({ params: idParamsSchema, body: vendorUpdateSchema }), update);
vendorsRouter.get("/:id/portal-access", manage(), validate({ params: idParamsSchema }), getAccess);
vendorsRouter.post("/:id/portal-access/code", manage(), validate({ params: idParamsSchema }), issueCode);
vendorsRouter.delete("/:id/portal-access", manage(), validate({ params: idParamsSchema }), revokeAccess);
