import { Router, type RequestHandler } from "express";
import { z } from "zod";
import {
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
import { input, validate } from "../../middleware/validate";
import { recordRead } from "../audit/reads";
import { presignImage } from "./images";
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
  await recordRead(req, "VIEW", "vendors", vendor.id);
  res.set(...NO_STORE).json(vendor);
};
const presign: RequestHandler = async (req, res) => {
  res.status(201).json(await presignImage(input<VendorImagePresign>(req).body));
};
const create: RequestHandler = async (req, res) => {
  res.status(201).set(...NO_STORE).json(await service.createVendor(input<VendorCreate>(req).body, actorOf(req)));
};
const update: RequestHandler = async (req, res) => {
  const { body, params } = input<VendorUpdate, unknown, IdParams>(req);
  res.set(...NO_STORE).json(await service.updateVendor(params.id, body, actorOf(req)));
};

/** Mounted at /v1/vendors. Only `/options` (name and ID) is open beyond `vendors:manage`. */
export const vendorsRouter = Router();
const manage = () => authorize("vendors:manage");

vendorsRouter.get("/options", authorize("projects:read"), validate({ query: z.object({}) }), options);
vendorsRouter.get("/", manage(), validate({ query: vendorListQuerySchema }), list);
vendorsRouter.post("/image-uploads", manage(), validate({ body: vendorImagePresignSchema }), presign);
vendorsRouter.post("/", manage(), validate({ body: vendorCreateSchema }), create);
vendorsRouter.get("/:id", manage(), validate({ params: idParamsSchema }), get);
vendorsRouter.patch("/:id", manage(), validate({ params: idParamsSchema, body: vendorUpdateSchema }), update);
