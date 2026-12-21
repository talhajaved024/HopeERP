import { Router } from "express";
import {
  idParamsSchema,
  projectCreateSchema,
  projectListQuerySchema,
  projectUpdateSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { optionalIdempotencyHeader, validate } from "../../middleware/validate";
import * as controller from "./controller";

export const projectsRouter = Router();

projectsRouter.get(
  "/",
  authorize("projects:read"),
  validate({ query: projectListQuerySchema }),
  controller.list,
);
projectsRouter.post(
  "/",
  authorize("projects:write"),
  validate({ headers: optionalIdempotencyHeader, body: projectCreateSchema }),
  controller.create,
);
projectsRouter.get(
  "/:id",
  authorize("projects:read"),
  validate({ params: idParamsSchema }),
  controller.get,
);
projectsRouter.patch(
  "/:id",
  authorize("projects:write"),
  validate({ params: idParamsSchema, body: projectUpdateSchema }),
  controller.update,
);
projectsRouter.get(
  "/:id/funding",
  authorize("projects:read"),
  validate({ params: idParamsSchema }),
  controller.funding,
);
