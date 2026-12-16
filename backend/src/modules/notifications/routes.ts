import { Router, type Request, type RequestHandler } from "express";
import {
  notificationIdParamsSchema,
  notificationListQuerySchema,
  type NotificationListQuery,
} from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { listNotifications, markAllRead, markRead, type Reader } from "./service";
import { openStream } from "./stream";

/**
 * /v1/notifications — the bell. Mounted outside the view-as router: notifications always belong
 * to the person actually signed in, never to a user whose portal they are viewing. Any signed-in
 * user may call these; what they see is filtered by their role (service.ts).
 */
function reader(req: Request): Reader {
  if (!req.user) throw unauthorized();
  return { id: req.user.id, role: req.user.role };
}

const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, NotificationListQuery>(req);
  res.set("Cache-Control", "private, no-store");
  res.json(await listNotifications(reader(req), query));
};

const read: RequestHandler = async (req, res) => {
  await markRead(reader(req), input<unknown, unknown, { id: string }>(req).params.id);
  res.status(204).end();
};

const readAll: RequestHandler = async (req, res) => {
  await markAllRead(reader(req));
  res.status(204).end();
};

export const notificationsRouter = Router();
notificationsRouter.get("/", authorize(), validate({ query: notificationListQuerySchema }), list);
notificationsRouter.get("/stream", authorize(), validate({}), (req, res) => openStream(req, res));
notificationsRouter.post("/read-all", authorize(), validate({}), readAll);
notificationsRouter.post("/:id/read", authorize(), validate({ params: notificationIdParamsSchema }), read);
