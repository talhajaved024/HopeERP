import { Router } from "express";
import { z } from "zod";
import {
  donationCreateSchema,
  donationListQuerySchema,
  donationUpdateSchema,
  IDEMPOTENCY_HEADER,
  idParamsSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

const idempotencyHeadersSchema = z.object({
  [IDEMPOTENCY_HEADER]: z.uuid("Idempotency-Key header must be a UUID"),
});

export const donationsRouter = Router();

donationsRouter.get(
  "/",
  authorize("donors:read"),
  validate({ query: donationListQuerySchema }),
  controller.list,
);
donationsRouter.post(
  "/",
  authorize("donations:write"),
  validate({ headers: idempotencyHeadersSchema, body: donationCreateSchema }),
  controller.create,
);
donationsRouter.get(
  "/:id",
  authorize("donors:read"),
  validate({ params: idParamsSchema }),
  controller.get,
);
donationsRouter.patch(
  "/:id",
  authorize("donations:write"),
  validate({ params: idParamsSchema, body: donationUpdateSchema }),
  controller.update,
);
