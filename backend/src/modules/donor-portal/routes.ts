import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import {
  COOKIE_DONOR_REFRESH,
  donorEmailSchema,
  donorLinkCheckSchema,
  donorLoginSchema,
  donorPhoneSchema,
  donorRegisterSchema,
  donorResetPasswordSchema,
  donorSetupCheckSchema,
  donorSetupSchema,
  donorVerifySchema,
  googleCallbackQuerySchema,
  IDEMPOTENCY_HEADER,
  idParamsSchema,
  portalSubmitSchema,
  proofPresignSchema,
  type DonorAuthConfig,
  type DonorEmail,
  type DonorLinkCheck,
  type DonorLogin,
  type DonorPhone,
  type DonorRegister,
  type DonorResetPassword,
  type DonorSetup,
  type DonorSetupCheck,
  type DonorVerify,
  type GoogleCallbackQuery,
  type PortalSubmit,
  type ProofPresign,
} from "@hope/shared";
import { getEnv } from "../../config/env";
import { HttpProblem, notFound, unauthorized } from "../../lib/problem";
import { donorRoute, publicRoute } from "../../middleware/authorize";
import { clientIp, userAgent } from "../../middleware/request-context";
import { input, validate } from "../../middleware/validate";
import * as announcements from "../announcements/service";
import * as donationForm from "../donation-form/public";
import * as content from "./content";
import {
  COOKIE_GOOGLE_FLOW,
  authenticateDonor,
  clearDonorCookies,
  clearGoogleFlowCookie,
  cookieOf,
  linkedDonor,
  setDonorCookies,
  setGoogleFlowCookie,
} from "./cookies";
import { beginGoogleFlow, exchangeGoogleCode, isGoogleEnabled, readGoogleFlow } from "./google";
import * as service from "./service";

type IdParams = { id: string };

const ctxOf = (req: Request): service.ReqCtx => ({ ip: clientIp(req), ua: userAgent(req) });

function currentDonor(req: Request): Express.AuthDonor {
  if (!req.donor) throw unauthorized();
  return req.donor;
}

// ---------- Sign-in, registration ------------------------------------

const config: RequestHandler = (_req, res) => {
  const body: DonorAuthConfig = { google: isGoogleEnabled() };
  res.json(body);
};

const register: RequestHandler = async (req, res) => {
  await service.register(input<DonorRegister>(req).body, ctxOf(req));
  res.status(202).end();
};

const verifyEmail: RequestHandler = async (req, res) => {
  const session = await service.verifyEmail(input<DonorVerify>(req).body, ctxOf(req));
  setDonorCookies(res, session);
  res.set("Cache-Control", "no-store").json({ donor: session.donor });
};

const resendVerification: RequestHandler = async (req, res) => {
  await service.resendVerification(input<DonorEmail>(req).body.email, ctxOf(req));
  res.status(202).end();
};

const login: RequestHandler = async (req, res) => {
  const session = await service.login(input<DonorLogin>(req).body, ctxOf(req));
  setDonorCookies(res, session);
  res.set("Cache-Control", "no-store").json({ donor: session.donor });
};

const refresh: RequestHandler = async (req, res) => {
  try {
    setDonorCookies(res, await service.rotateRefresh(cookieOf(req, COOKIE_DONOR_REFRESH), ctxOf(req)));
    res.status(204).end();
  } catch (err) {
    clearDonorCookies(res);
    throw err;
  }
};

const logout: RequestHandler = async (req, res) => {
  await service.logout(cookieOf(req, COOKIE_DONOR_REFRESH), ctxOf(req));
  clearDonorCookies(res);
  res.status(204).end();
};

const forgotPassword: RequestHandler = async (req, res) => {
  await service.forgotPassword(input<DonorEmail>(req).body.email, ctxOf(req));
  res.status(202).end();
};

const checkLink: RequestHandler = async (req, res) => {
  const { token, purpose } = input<DonorLinkCheck>(req).body;
  res.set("Cache-Control", "no-store").json(await service.checkLink(token, purpose, ctxOf(req)));
};

const setupCheck: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await service.checkSetup(input<DonorSetupCheck>(req).body, ctxOf(req)));
};

const setup: RequestHandler = async (req, res) => {
  const session = await service.completeSetup(input<DonorSetup>(req).body, ctxOf(req));
  setDonorCookies(res, session);
  res.set("Cache-Control", "no-store").json({ donor: session.donor });
};

const resetPassword: RequestHandler = async (req, res) => {
  await service.resetPassword(input<DonorResetPassword>(req).body, ctxOf(req));
  clearDonorCookies(res);
  res.status(204).end();
};

// ---------- Google ----------------------------------------------------

const donorLoginPage = (error?: string) => `${getEnv().portalUrl}/login?as=donor${error ? `&error=${error}` : ""}`;

const googleStart: RequestHandler = (_req, res) => {
  if (!isGoogleEnabled()) throw notFound();
  const flow = beginGoogleFlow();
  setGoogleFlowCookie(res, flow.cookie);
  res.set("Cache-Control", "no-store").redirect(302, flow.url);
};

/**
 * Google sends the browser back here. Whatever goes wrong, the visitor lands on the donor
 * sign-in page with a plain message; the reason goes to the log, never to the address bar.
 */
const googleCallback: RequestHandler = async (req, res) => {
  const { query } = input<unknown, GoogleCallbackQuery>(req);
  res.set("Cache-Control", "no-store");
  const flow = readGoogleFlow(cookieOf(req, COOKIE_GOOGLE_FLOW), query.state);
  clearGoogleFlowCookie(res);
  if (!isGoogleEnabled() || !flow || !query.code || query.error) {
    req.log.warn({ googleError: query.error, hadFlow: Boolean(flow) }, "Google sign-in was not completed");
    res.redirect(302, donorLoginPage(query.error === "access_denied" ? "google-cancelled" : "google"));
    return;
  }
  try {
    const profile = await exchangeGoogleCode(query.code, flow);
    setDonorCookies(res, await service.googleSignIn(profile, ctxOf(req)));
    res.redirect(302, `${getEnv().portalUrl}/my`);
  } catch (err) {
    req.log.warn({ err }, "Google sign-in failed");
    const unconfirmed = err instanceof HttpProblem && err.slug === service.GOOGLE_ADDRESS_UNCONFIRMED;
    res.redirect(302, donorLoginPage(unconfirmed ? "google-address" : "google"));
  }
};

// ---------- The donor's own data --------------------------------------

const me: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await service.me(currentDonor(req)));
};

const addPhone: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await service.addPhone(currentDonor(req), input<DonorPhone>(req).body.phone, ctxOf(req)));
};

const cancelLinkRequest: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await service.cancelLinkRequest(currentDonor(req), ctxOf(req)));
};

const donations: RequestHandler = async (req, res) => {
  // The signed media links inside expire: never let anything cache the answer.
  res.set("Cache-Control", "no-store").json(await content.listDonations(linkedDonor(req).donorId));
};

const donation: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.set("Cache-Control", "no-store").json(await content.getDonation(linkedDonor(req).donorId, params.id));
};

const receiptDownload: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  const url = await content.receiptDownloadUrl(linkedDonor(req), params.id, clientIp(req));
  res.set("Cache-Control", "no-store").redirect(302, url);
};

const completionReportDownload: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  const url = await content.completionReportDownloadUrl(linkedDonor(req), params.id, clientIp(req));
  res.set("Cache-Control", "no-store").redirect(302, url);
};

const donationFormLists: RequestHandler = async (_req, res) => {
  res.set("Cache-Control", "no-store").json(await donationForm.formLists());
};

const proofUpload: RequestHandler = async (req, res) => {
  res.status(201).json(await donationForm.presignPortalUpload(linkedDonor(req).accountId, input<ProofPresign>(req).body, clientIp(req)));
};

const idempotencyHeadersSchema = z.object({ [IDEMPOTENCY_HEADER]: z.uuid("Idempotency-Key header must be a UUID") });

const submitDonation: RequestHandler = async (req, res) => {
  const { body, headers } = input<PortalSubmit, unknown, unknown, z.infer<typeof idempotencyHeadersSchema>>(req);
  const { replayed } = await donationForm.submitFromPortal(linkedDonor(req), body, headers[IDEMPOTENCY_HEADER], clientIp(req));
  res.status(replayed ? 200 : 201).json({ received: true });
};

const submissionList: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await donationForm.listOwnSubmissions(linkedDonor(req).donorId));
};

const announcementList: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await announcements.listForDonor(currentDonor(req).accountId));
};

const announcementRead: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await announcements.markReadByDonor(currentDonor(req).accountId, params.id);
  res.status(204).end();
};

const announcementsReadAll: RequestHandler = async (req, res) => {
  await announcements.markAllReadByDonor(currentDonor(req).accountId);
  res.status(204).end();
};

/**
 * Mounted at /v1/donor-portal, outside the staff routes: nothing here accepts a staff session,
 * and no staff route accepts a donor session.
 */
export const donorPortalRouter = Router();
donorPortalRouter.use(authenticateDonor);

// No session yet. Each is rate limited inside the service.
donorPortalRouter.get("/auth/config", publicRoute(), validate({}), config);
donorPortalRouter.post("/auth/register", publicRoute(), validate({ body: donorRegisterSchema }), register);
donorPortalRouter.post("/auth/verify-email", publicRoute(), validate({ body: donorVerifySchema }), verifyEmail);
donorPortalRouter.post("/auth/resend-verification", publicRoute(), validate({ body: donorEmailSchema }), resendVerification);
donorPortalRouter.post("/auth/login", publicRoute(), validate({ body: donorLoginSchema }), login);
donorPortalRouter.post("/auth/forgot-password", publicRoute(), validate({ body: donorEmailSchema }), forgotPassword);
donorPortalRouter.post("/auth/reset-password", publicRoute(), validate({ body: donorResetPasswordSchema }), resetPassword);
donorPortalRouter.post("/auth/check-link", publicRoute(), validate({ body: donorLinkCheckSchema }), checkLink);
// Portal access given by staff: Donor ID + one-time setup code.
donorPortalRouter.post("/auth/setup/check", publicRoute(), validate({ body: donorSetupCheckSchema }), setupCheck);
donorPortalRouter.post("/auth/setup", publicRoute(), validate({ body: donorSetupSchema }), setup);
donorPortalRouter.get("/auth/google/start", publicRoute(), validate({}), googleStart);
donorPortalRouter.get("/auth/google/callback", publicRoute(), validate({ query: googleCallbackQuerySchema }), googleCallback);

// Authenticated by the donor refresh cookie rather than the (possibly expired) access token.
donorPortalRouter.post("/auth/refresh", publicRoute(), validate({}), refresh);
donorPortalRouter.post("/auth/logout", publicRoute(), validate({}), logout);

// Any signed-in donor account, linked to its donor record or not yet: the session and the phone step.
donorPortalRouter.get("/me", donorRoute({ linked: false }), validate({}), me);
donorPortalRouter.post("/me/phone", donorRoute({ linked: false }), validate({ body: donorPhoneSchema }), addPhone);
donorPortalRouter.post("/me/link-request/cancel", donorRoute({ linked: false }), validate({}), cancelLinkRequest);

// A donor linked to their record, and only that record's data.
donorPortalRouter.get("/donations", donorRoute(), validate({}), donations);
donorPortalRouter.get("/donations/:id", donorRoute(), validate({ params: idParamsSchema }), donation);
donorPortalRouter.get("/receipts/:id/download", donorRoute(), validate({ params: idParamsSchema }), receiptDownload);
donorPortalRouter.get("/projects/:id/completion-report", donorRoute(), validate({ params: idParamsSchema }), completionReportDownload);
// A donor sends a donation of their own: it waits for staff, and changes no record until they accept it.
donorPortalRouter.get("/donation-form", donorRoute(), validate({}), donationFormLists);
donorPortalRouter.post("/donation-form/proof-uploads", donorRoute(), validate({ body: proofPresignSchema }), proofUpload);
donorPortalRouter.get("/submissions", donorRoute(), validate({}), submissionList);
donorPortalRouter.post("/submissions", donorRoute(), validate({ headers: idempotencyHeadersSchema, body: portalSubmitSchema }), submitDonation);
// Announcements from the club go to every donor account, linked or not; a donor marks them read.
donorPortalRouter.get("/announcements", donorRoute({ linked: false }), validate({}), announcementList);
donorPortalRouter.post("/announcements/read-all", donorRoute({ linked: false }), validate({}), announcementsReadAll);
donorPortalRouter.post("/announcements/:id/read", donorRoute({ linked: false }), validate({ params: idParamsSchema }), announcementRead);
