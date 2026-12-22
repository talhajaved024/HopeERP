import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import {
  formOpenSchema,
  formPhoneSchema,
  formProofPresignSchema,
  formSubmitSchema,
  IDEMPOTENCY_HEADER,
  idParamsSchema,
  submissionAcceptSchema,
  submissionListQuerySchema,
  submissionRejectSchema,
  type FormOpen,
  type FormPhone,
  type FormProofPresign,
  type FormSubmit,
  type SubmissionAccept,
  type SubmissionListQuery,
  type SubmissionReject,
} from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize, publicRoute } from "../../middleware/authorize";
import { clientIp } from "../../middleware/request-context";
import { input, validate } from "../../middleware/validate";
import { ownerOf, scopeOf } from "../access/scope";
import { recordRead, recordVisit } from "../audit/reads";
import { sendProof } from "../donation-proofs/routes";
import * as links from "./links";
import * as form from "./public";
import * as submissions from "./submissions";

type IdParams = { id: string };
const idempotencyHeadersSchema = z.object({ [IDEMPOTENCY_HEADER]: z.uuid("Idempotency-Key header must be a UUID") });
type IdempotencyHeaders = z.infer<typeof idempotencyHeadersSchema>;

// ---------- Public: anyone with a staff member's link ------------------
const open: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await form.openForm(input<FormOpen>(req).body.token));
};
const phone: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await form.checkPhone(input<FormPhone>(req).body, clientIp(req)));
};
const presign: RequestHandler = async (req, res) => {
  res.status(201).json(await form.presignUpload(input<FormProofPresign>(req).body, clientIp(req)));
};
const submit: RequestHandler = async (req, res) => {
  const { body, headers } = input<FormSubmit, unknown, unknown, IdempotencyHeaders>(req);
  const { replayed } = await form.submitForm(body, headers[IDEMPOTENCY_HEADER], clientIp(req));
  res.status(replayed ? 200 : 201).json({ received: true });
};

/** Mounted at /v1/donation-form. The token travels in the body, so it is not in the API's request log. */
export const donationFormRouter = Router();
donationFormRouter.post("/open", publicRoute(), validate({ body: formOpenSchema }), open);
donationFormRouter.post("/phone", publicRoute(), validate({ body: formPhoneSchema }), phone);
donationFormRouter.post("/proof-uploads", publicRoute(), validate({ body: formProofPresignSchema }), presign);
donationFormRouter.post("/submissions", publicRoute(), validate({ headers: idempotencyHeadersSchema, body: formSubmitSchema }), submit);

// ---------- Staff: their own link --------------------------------------
const getLink: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store").json(await links.getLink(ownerOf(req)));
};
const replaceLink: RequestHandler = async (req, res) => {
  res.status(201).set("Cache-Control", "no-store").json(await links.replaceLink(ownerOf(req), actorOf(req)));
};
const closeLink: RequestHandler = async (req, res) => {
  res.json(await links.closeLink(ownerOf(req), actorOf(req)));
};

const mayRecord = () => authorize("donors:write", "donations:write");
/** Accepting records a payment too: the same permission as recording one anywhere else. */
const mayAccept = () => authorize("donors:write", "donations:write", "payments:write");
const nothing = () => validate({ query: z.object({}) });

/** Mounted at /v1/donation-form-link. */
export const donationFormLinkRouter = Router();
donationFormLinkRouter.get("/", mayRecord(), nothing(), getLink);
donationFormLinkRouter.post("/", mayRecord(), nothing(), replaceLink);
donationFormLinkRouter.post("/close", mayRecord(), nothing(), closeLink);

// ---------- Staff: what donors sent ------------------------------------
async function readerOf(req: Request): Promise<submissions.Reader> {
  if (!req.user) throw unauthorized();
  return { role: req.user.role, scope: await scopeOf(req) };
}
const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, SubmissionListQuery>(req);
  res.set("Cache-Control", "no-store").json(await submissions.listSubmissions(query, await readerOf(req)));
};
const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  const submission = await submissions.getSubmission(params.id, await readerOf(req));
  await recordRead(req, "VIEW", "donation_submissions", params.id);
  res.set("Cache-Control", "no-store").json(submission);
};
const file: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  const proof = await submissions.readSubmissionProof(params.id, await scopeOf(req));
  await recordVisit(req, "donation_submissions", params.id);
  sendProof(res, proof);
};
const accept: RequestHandler = async (req, res) => {
  const { params, body } = input<SubmissionAccept, unknown, IdParams>(req);
  res.json(await submissions.acceptSubmission(params.id, body, actorOf(req), await readerOf(req)));
};
const reject: RequestHandler = async (req, res) => {
  const { params, body } = input<SubmissionReject, unknown, IdParams>(req);
  res.json(await submissions.rejectSubmission(params.id, body.note, actorOf(req), await readerOf(req)));
};

const id = () => validate({ params: idParamsSchema });
/** Mounted at /v1/donation-submissions. */
export const donationSubmissionsRouter = Router();
donationSubmissionsRouter.get("/", mayRecord(), validate({ query: submissionListQuerySchema }), list);
donationSubmissionsRouter.get("/:id", mayRecord(), id(), get);
donationSubmissionsRouter.get("/:id/proof/file", mayRecord(), id(), file);
donationSubmissionsRouter.post("/:id/accept", mayAccept(), validate({ params: idParamsSchema, body: submissionAcceptSchema }), accept);
donationSubmissionsRouter.post("/:id/reject", mayRecord(), validate({ params: idParamsSchema, body: submissionRejectSchema }), reject);
