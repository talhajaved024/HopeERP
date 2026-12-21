import { Router } from "express";
import {
  donorCreateSchema,
  donorListQuerySchema,
  donorUpdateSchema,
  idParamsSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

export const donorsRouter = Router();

donorsRouter.get(
  "/",
  authorize("donors:read"),
  validate({ query: donorListQuerySchema }),
  controller.list,
);
donorsRouter.post(
  "/",
  authorize("donors:write"),
  validate({ body: donorCreateSchema }),
  controller.create,
);
donorsRouter.get(
  "/:id",
  authorize("donors:read"),
  validate({ params: idParamsSchema }),
  controller.get,
);
donorsRouter.patch(
  "/:id",
  authorize("donors:write"),
  validate({ params: idParamsSchema, body: donorUpdateSchema }),
  controller.update,
);
donorsRouter.delete(
  "/:id",
  authorize("donors:write", "records:remove"),
  validate({ params: idParamsSchema }),
  controller.remove,
);
donorsRouter.get(
  "/:id/timeline",
  authorize("donors:read"),
  validate({ params: idParamsSchema }),
  controller.timeline,
);
