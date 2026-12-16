import { Router } from "express";
import {
  changePasswordSchema,
  forgotPasswordBodySchema,
  idParamsSchema,
  inviteAcceptSchema,
  inviteCheckSchema,
  loginBodySchema,
  mfaBodySchema,
  mfaEnrollBodySchema,
  resetPasswordBodySchema,
  resetTokenCheckSchema,
} from "@hope/shared";
import { authorize, publicRoute } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

export const authRouter = Router();

// Public endpoints: no session yet. Each is rate limited inside the service.
authRouter.post("/login", publicRoute(), validate({ body: loginBodySchema }), controller.login);
authRouter.post(
  "/mfa/enroll",
  publicRoute(),
  validate({ body: mfaEnrollBodySchema }),
  controller.enrollMfa,
);
authRouter.post("/mfa", publicRoute(), validate({ body: mfaBodySchema }), controller.completeMfa);
authRouter.post(
  "/forgot-password",
  publicRoute(),
  validate({ body: forgotPasswordBodySchema }),
  controller.forgotPassword,
);
authRouter.post(
  "/reset-password/check",
  publicRoute(),
  validate({ body: resetTokenCheckSchema }),
  controller.checkResetToken,
);
authRouter.post(
  "/reset-password",
  publicRoute(),
  validate({ body: resetPasswordBodySchema }),
  controller.resetPassword,
);
// A new staff member's invitation link (Admin → Users → Invite).
authRouter.post("/invite/check", publicRoute(), validate({ body: inviteCheckSchema }), controller.checkInvite);
authRouter.post("/invite/accept", publicRoute(), validate({ body: inviteAcceptSchema }), controller.acceptInvite);

// Authenticated by the refresh cookie rather than the (possibly expired) access token.
authRouter.post("/refresh", publicRoute(), validate({}), controller.refresh);
authRouter.post("/logout", publicRoute(), validate({}), controller.logout);

// Any signed-in user.
authRouter.post("/logout-all", authorize(), validate({}), controller.logoutAll);
authRouter.post(
  "/change-password",
  authorize(),
  validate({ body: changePasswordSchema }),
  controller.changePassword,
);
authRouter.get("/me", authorize(), validate({}), controller.me);
authRouter.get("/sessions", authorize(), validate({}), controller.listSessions);
authRouter.delete(
  "/sessions/:id",
  authorize(),
  validate({ params: idParamsSchema }),
  controller.revokeSession,
);
