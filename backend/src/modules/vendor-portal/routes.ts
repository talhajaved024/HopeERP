import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import {
  COOKIE_VENDOR_ACCESS,
  COOKIE_VENDOR_CSRF,
  COOKIE_VENDOR_REFRESH,
  IDEMPOTENCY_HEADER,
  idParamsSchema,
  projectUploadCreateSchema,
  projectUploadPresignSchema,
  vendorFamilySchema,
  vendorLoginSchema,
  vendorSetupCheckSchema,
  vendorSetupSchema,
  type ProjectUploadCreate,
  type ProjectUploadPresign,
  type VendorFamily,
  type VendorLogin,
  type VendorSetup,
  type VendorSetupCheck,
} from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { ACCESS_TTL_SECONDS, verifyVendorAccess } from "../../lib/tokens";
import { publicRoute, vendorRoute } from "../../middleware/authorize";
import { issueCsrfToken } from "../../middleware/csrf";
import { clientIp, userAgent } from "../../middleware/request-context";
import { input, validate } from "../../middleware/validate";
import { cookieOf } from "../donor-portal/cookies";
import type { ReqCtx } from "../donor-portal/service";
import * as projects from "./projects";
import * as service from "./service";

type IdParams = { id: string };
const NO_STORE = ["Cache-Control", "private, no-store"] as const;

// ---------- Session cookies: a vendor's own, never a staff or donor session ----------

const base: CookieOptions = { secure: true, sameSite: "lax", path: "/" };
const REFRESH_MAX_AGE_MS = service.VENDOR_REFRESH_TTL_DAYS * 86_400_000;

function setCookies(res: Response, session: service.IssuedVendorSession): void {
  res.cookie(COOKIE_VENDOR_ACCESS, session.access, { ...base, httpOnly: true, maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(COOKIE_VENDOR_REFRESH, session.refresh, { ...base, httpOnly: true, maxAge: REFRESH_MAX_AGE_MS });
  res.cookie(COOKIE_VENDOR_CSRF, issueCsrfToken(), { ...base, httpOnly: false, maxAge: REFRESH_MAX_AGE_MS });
}
function clearCookies(res: Response): void {
  res.clearCookie(COOKIE_VENDOR_ACCESS, { ...base, httpOnly: true });
  res.clearCookie(COOKIE_VENDOR_REFRESH, { ...base, httpOnly: true });
  res.clearCookie(COOKIE_VENDOR_CSRF, { ...base, httpOnly: false });
}

/** Sets `req.vendor` while the sign-in is live. Never rejects: that is `vendorRoute()`'s job. */
const authenticateVendor: RequestHandler = async (req, _res, next) => {
  const claims = await verifyVendorAccess(cookieOf(req, COOKIE_VENDOR_ACCESS));
  if (claims && (await service.isLive(claims.sid, claims.sub))) req.vendor = { id: claims.sub };
  next();
};

const ctxOf = (req: Request): ReqCtx => ({ ip: clientIp(req), ua: userAgent(req) });
function vendorOf(req: Request): string {
  if (!req.vendor) throw unauthorized();
  return req.vendor.id;
}

// ---------- Sign-in ----------------------------------------------------------------

function signedIn(res: Response, session: service.IssuedVendorSession): void {
  setCookies(res, session);
  res.set(...NO_STORE).json({ vendor: session.vendor });
}
const login: RequestHandler = async (req, res) => signedIn(res, await service.login(input<VendorLogin>(req).body, ctxOf(req)));
const setup: RequestHandler = async (req, res) => signedIn(res, await service.completeSetup(input<VendorSetup>(req).body, ctxOf(req)));
const setupCheck: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await service.checkSetup(input<VendorSetupCheck>(req).body, ctxOf(req)));
};
const refresh: RequestHandler = async (req, res) => {
  try {
    setCookies(res, await service.rotateRefresh(cookieOf(req, COOKIE_VENDOR_REFRESH), ctxOf(req)));
    res.status(204).end();
  } catch (err) {
    clearCookies(res);
    throw err;
  }
};
const logout: RequestHandler = async (req, res) => {
  await service.logout(cookieOf(req, COOKIE_VENDOR_REFRESH), ctxOf(req));
  clearCookies(res);
  res.status(204).end();
};

// ---------- Projects ---------------------------------------------------------------

const me: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await service.me(vendorOf(req)));
};
const list: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await projects.listProjects(vendorOf(req)));
};
const get: RequestHandler = async (req, res) => {
  res.set(...NO_STORE).json(await projects.getProject(vendorOf(req), input<unknown, unknown, IdParams>(req).params.id));
};
const presign: RequestHandler = async (req, res) => {
  const { body, params } = input<ProjectUploadPresign, unknown, IdParams>(req);
  res.status(201).json(await projects.presign(vendorOf(req), params.id, body));
};
const addUpload: RequestHandler = async (req, res) => {
  const { body, params } = input<ProjectUploadCreate, unknown, IdParams>(req);
  res.status(201).set(...NO_STORE).json(await projects.addUpload(vendorOf(req), params.id, body, clientIp(req)));
};
const withdrawUpload: RequestHandler = async (req, res) => {
  await projects.withdrawUpload(vendorOf(req), input<unknown, unknown, IdParams>(req).params.id, clientIp(req));
  res.status(204).end();
};
const idempotencyHeaders = z.object({ [IDEMPOTENCY_HEADER]: z.uuid("Idempotency-Key header must be a UUID") });
const addFamily: RequestHandler = async (req, res) => {
  const { body, params, headers } = input<VendorFamily, unknown, IdParams, z.infer<typeof idempotencyHeaders>>(req);
  const { family, replayed } = await projects.addFamily(vendorOf(req), params.id, body, headers[IDEMPOTENCY_HEADER], clientIp(req));
  res.status(replayed ? 200 : 201).set(...NO_STORE).json(family);
};
const withdrawFamily: RequestHandler = async (req, res) => {
  await projects.withdrawFamily(vendorOf(req), input<unknown, unknown, IdParams>(req).params.id, clientIp(req));
  res.status(204).end();
};

/** Mounted at /v1/vendor-portal. */
export const vendorPortalRouter = Router();
const nothing = () => validate({ body: z.object({}).optional() });
const id = () => validate({ params: idParamsSchema });

vendorPortalRouter.use(authenticateVendor);
vendorPortalRouter.post("/auth/login", publicRoute(), validate({ body: vendorLoginSchema }), login);
vendorPortalRouter.post("/auth/setup/check", publicRoute(), validate({ body: vendorSetupCheckSchema }), setupCheck);
vendorPortalRouter.post("/auth/setup", publicRoute(), validate({ body: vendorSetupSchema }), setup);
vendorPortalRouter.post("/auth/refresh", publicRoute(), nothing(), refresh);
vendorPortalRouter.post("/auth/logout", publicRoute(), nothing(), logout);

vendorPortalRouter.get("/me", vendorRoute(), nothing(), me);
vendorPortalRouter.get("/projects", vendorRoute(), nothing(), list);
vendorPortalRouter.get("/projects/:id", vendorRoute(), id(), get);
vendorPortalRouter.post("/projects/:id/uploads/presign", vendorRoute(), validate({ params: idParamsSchema, body: projectUploadPresignSchema }), presign);
vendorPortalRouter.post("/projects/:id/uploads", vendorRoute(), validate({ params: idParamsSchema, body: projectUploadCreateSchema }), addUpload);
vendorPortalRouter.delete("/uploads/:id", vendorRoute(), id(), withdrawUpload);
vendorPortalRouter.post("/projects/:id/families", vendorRoute(), validate({ params: idParamsSchema, headers: idempotencyHeaders, body: vendorFamilySchema }), addFamily);
vendorPortalRouter.delete("/families/:id", vendorRoute(), id(), withdrawFamily);
