import { Router } from "express";
import {
  avatarPresignSchema,
  idParamsSchema,
  userCreateSchema,
  userListQuerySchema,
  userUpdateSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

/**
 * Mounted at /v1/admin/users. Everything here requires `users:manage` (the super admin and
 * Manager Operations). Staff are invited (POST /): nobody sets another person's password.
 */
export const usersRouter = Router();
const manage = () => authorize("users:manage");

usersRouter.get("/", manage(), validate({ query: userListQuerySchema }), controller.list);
usersRouter.post("/", manage(), validate({ body: userCreateSchema }), controller.create);
usersRouter.post(
  "/avatar-uploads",
  manage(),
  validate({ body: avatarPresignSchema }),
  controller.presignAvatarUpload,
);
usersRouter.get("/:id", manage(), validate({ params: idParamsSchema }), controller.get);
usersRouter.patch(
  "/:id",
  manage(),
  validate({ params: idParamsSchema, body: userUpdateSchema }),
  controller.update,
);
usersRouter.post(
  "/:id/reset-password",
  manage(),
  validate({ params: idParamsSchema }),
  controller.resetPassword,
);
usersRouter.post(
  "/:id/resend-invite",
  manage(),
  validate({ params: idParamsSchema }),
  controller.resendInvite,
);
usersRouter.post(
  "/:id/reset-mfa",
  manage(),
  validate({ params: idParamsSchema }),
  controller.resetMfa,
);
usersRouter.get(
  "/:id/sessions",
  manage(),
  validate({ params: idParamsSchema }),
  controller.listSessions,
);
usersRouter.post(
  "/:id/revoke-sessions",
  manage(),
  validate({ params: idParamsSchema }),
  controller.revokeSessions,
);
