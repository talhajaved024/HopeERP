import type { Request, RequestHandler } from "express";
import type { AvatarPresign, UserCreate, UserListQuery, UserUpdate } from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import { presignAvatar } from "./avatars";
import * as service from "./service";

type IdParams = { id: string };

/**
 * The requester, as the users service sees them. Inside an impersonation view this is the
 * viewed user (their role decides what is visible), and starting another view is not offered.
 */
function viewerOf(req: Request): service.Viewer {
  if (!req.user) throw unauthorized();
  return { id: req.user.id, role: req.user.role, canImpersonate: req.user.mfa && !req.user.viewAs };
}

export const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, UserListQuery>(req);
  res.json(await service.listUsers(query, viewerOf(req)));
};

export const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json(await service.getUser(params.id, viewerOf(req)));
};

export const create: RequestHandler = async (req, res) => {
  const { body } = input<UserCreate>(req);
  res.status(201).json(await service.createUserByAdmin(body, actorOf(req), viewerOf(req)));
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<UserUpdate, unknown, IdParams>(req);
  res.json(await service.updateUser(params.id, body, actorOf(req), viewerOf(req)));
};

export const presignAvatarUpload: RequestHandler = async (req, res) => {
  const { body } = input<AvatarPresign>(req);
  res.status(201).json(await presignAvatar(body));
};

export const resetPassword: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await service.resetUserPassword(params.id, actorOf(req), viewerOf(req));
  res.status(204).end();
};

export const resendInvite: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json(await service.resendInvitation(params.id, actorOf(req), viewerOf(req)));
};

export const resetMfa: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await service.resetUserMfa(params.id, actorOf(req), viewerOf(req));
  res.status(204).end();
};

export const listSessions: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json({ data: await service.listUserSessions(params.id, viewerOf(req)) });
};

export const revokeSessions: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await service.revokeUserSessions(params.id, actorOf(req), viewerOf(req));
  res.status(204).end();
};
