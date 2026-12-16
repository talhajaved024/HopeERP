import { Router } from "express";
import {
  allocationCreateSchema,
  allocationListQuerySchema,
  allocationUpdateSchema,
  idParamsSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

/**
 * Mounted at /v1/allocations.
 *
 * There is deliberately no DELETE route yet: docs/02-backend.md §8 lists one, but the database
 * role has no DELETE privilege on donation_allocations and the project rules say allocations are
 * never deleted. Until that contradiction is settled, an allocation is corrected with PATCH.
 */
export const allocationsRouter = Router();

// An allocation exposes both a donor's gift and a project, so reading needs both permissions.
allocationsRouter.get(
  "/",
  authorize("donors:read", "projects:read"),
  validate({ query: allocationListQuerySchema }),
  controller.list,
);
allocationsRouter.post(
  "/",
  authorize("allocations:write"),
  validate({ body: allocationCreateSchema }),
  controller.create,
);
allocationsRouter.patch(
  "/:id",
  authorize("allocations:write"),
  validate({ params: idParamsSchema, body: allocationUpdateSchema }),
  controller.update,
);
