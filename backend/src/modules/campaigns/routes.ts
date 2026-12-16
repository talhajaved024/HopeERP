import { Router } from "express";
import { campaignCreateSchema, campaignUpdateSchema, idParamsSchema } from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

export const campaignsRouter = Router();

campaignsRouter.get("/", authorize("donors:read"), validate({}), controller.list);
campaignsRouter.post(
  "/",
  authorize("donations:write"),
  validate({ body: campaignCreateSchema }),
  controller.create,
);
campaignsRouter.patch(
  "/:id",
  authorize("donations:write"),
  validate({ params: idParamsSchema, body: campaignUpdateSchema }),
  controller.update,
);
