import type { Request } from "express";
import type { Actor } from "../db/tx";
import { unauthorized } from "../lib/problem";
import { clientIp } from "./request-context";

/**
 * The person performing a write (recorded by the audit trigger). While a super user acts in
 * another user's portal, that is the super user, with the viewed user as `onBehalfOf`.
 */
export function actorOf(req: Request): Actor & { id: string } {
  if (!req.user) throw unauthorized();
  const view = req.user.viewAs;
  return view
    ? { id: view.actorId, ip: clientIp(req), onBehalfOf: req.user.id }
    : { id: req.user.id, ip: clientIp(req) };
}
