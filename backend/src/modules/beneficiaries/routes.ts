import { Router } from "express";
import {
  beneficiaryCreateSchema,
  beneficiaryParamsSchema,
  beneficiaryUpdateSchema,
  idParamsSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

/** Mounted at the /v1 root: beneficiaries live under their project. */
export const beneficiariesRouter = Router();

beneficiariesRouter.get(
  "/projects/:id/beneficiaries",
  authorize("projects:read"),
  validate({ params: idParamsSchema }),
  controller.list,
);
beneficiariesRouter.post(
  "/projects/:id/beneficiaries",
  authorize("projects:write"),
  validate({ params: idParamsSchema, body: beneficiaryCreateSchema }),
  controller.create,
);
beneficiariesRouter.patch(
  "/projects/:id/beneficiaries/:bid",
  authorize("projects:write"),
  validate({ params: beneficiaryParamsSchema, body: beneficiaryUpdateSchema }),
  controller.update,
);
beneficiariesRouter.delete(
  "/projects/:id/beneficiaries/:bid",
  authorize("projects:write", "records:remove"),
  validate({ params: beneficiaryParamsSchema }),
  controller.remove,
);
