import type { Request, RequestHandler } from "express";
import {
  COOKIE_REFRESH,
  type ChangePassword,
  type ForgotPasswordBody,
  type InviteAccept,
  type InviteCheck,
  type LoginBody,
  type LoginResponse,
  type MfaBody,
  type MfaEnrollBody,
  type MfaResponse,
  type ResetPasswordBody,
  type ResetTokenCheck,
} from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { clientIp, userAgent } from "../../middleware/request-context";
import { input } from "../../middleware/validate";
import { clearSessionCookies, setSessionCookies } from "./cookies";
import * as service from "./service";

function ctxOf(req: Request): service.ReqCtx {
  return { ip: clientIp(req), ua: userAgent(req) };
}

function refreshCookie(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown>)[COOKIE_REFRESH];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function currentUser(req: Request): Express.AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export const login: RequestHandler = async (req, res) => {
  const { body } = input<LoginBody>(req);
  const result = await service.login(body, ctxOf(req));
  if (result.mfaRequired) {
    const response: LoginResponse = result;
    res.json(response);
    return;
  }
  setSessionCookies(res, result.session);
  const response: LoginResponse = { mfaRequired: false, user: result.session.user };
  res.json(response);
};

export const enrollMfa: RequestHandler = async (req, res) => {
  const { body } = input<MfaEnrollBody>(req);
  res.set("Cache-Control", "no-store").json(await service.enrollMfa(body.ticket));
};

export const completeMfa: RequestHandler = async (req, res) => {
  const { body } = input<MfaBody>(req);
  const result = await service.completeMfa(body, ctxOf(req));
  setSessionCookies(res, result.session);
  const response: MfaResponse = {
    user: result.session.user,
    ...(result.recoveryCodes ? { recoveryCodes: result.recoveryCodes } : {}),
  };
  res.set("Cache-Control", "no-store").json(response);
};

export const refresh: RequestHandler = async (req, res) => {
  try {
    const session = await service.rotateRefresh(refreshCookie(req), ctxOf(req));
    setSessionCookies(res, session);
    res.status(204).end();
  } catch (err) {
    clearSessionCookies(res);
    throw err;
  }
};

export const logout: RequestHandler = async (req, res) => {
  await service.logout(refreshCookie(req), ctxOf(req));
  clearSessionCookies(res);
  res.status(204).end();
};

export const logoutAll: RequestHandler = async (req, res) => {
  await service.logoutAll(currentUser(req).id, ctxOf(req));
  clearSessionCookies(res);
  res.status(204).end();
};

export const forgotPassword: RequestHandler = async (req, res) => {
  const { body } = input<ForgotPasswordBody>(req);
  await service.forgotPassword(body, ctxOf(req));
  res.status(202).end();
};

export const checkResetToken: RequestHandler = async (req, res) => {
  const { body } = input<ResetTokenCheck>(req);
  res.set("Cache-Control", "no-store").json(await service.checkResetToken(body.token, ctxOf(req)));
};

export const resetPassword: RequestHandler = async (req, res) => {
  const { body } = input<ResetPasswordBody>(req);
  await service.resetPassword(body, ctxOf(req));
  clearSessionCookies(res);
  res.status(204).end();
};

export const checkInvite: RequestHandler = async (req, res) => {
  const { body } = input<InviteCheck>(req);
  res.set("Cache-Control", "no-store").json(await service.checkInvite(body.token, ctxOf(req)));
};

/** Answers like login: an MFA ticket, or session cookies for a role that needs no second step. */
export const acceptInvite: RequestHandler = async (req, res) => {
  const { body } = input<InviteAccept>(req);
  const result = await service.acceptInvite(body, ctxOf(req));
  res.set("Cache-Control", "no-store");
  if (result.mfaRequired) {
    const response: LoginResponse = result;
    res.json(response);
    return;
  }
  setSessionCookies(res, result.session);
  const response: LoginResponse = { mfaRequired: false, user: result.session.user };
  res.json(response);
};

export const changePassword: RequestHandler = async (req, res) => {
  const { body } = input<ChangePassword>(req);
  await service.changePassword(currentUser(req), body, ctxOf(req));
  res.status(204).end();
};

export const me: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await service.me(currentUser(req)));
};

export const listSessions: RequestHandler = async (req, res) => {
  res.json({ data: await service.listSessions(currentUser(req)) });
};

export const revokeSession: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, { id: string }>(req);
  await service.revokeSession(currentUser(req), params.id, ctxOf(req));
  res.status(204).end();
};
