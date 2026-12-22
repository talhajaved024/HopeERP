import { Router, type RequestHandler, type Response } from "express";
import { idParamsSchema, proofAttachSchema, proofParamsSchema, proofPresignSchema, type ProofAttach, type ProofParams, type ProofPresign } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { assertInScope, scopeOf } from "../access/scope";
import { recordVisit } from "../audit/reads";
import { presignProof } from "./files";
import * as service from "./service";

type IdParams = { id: string };

/** A proof belongs to its donation: only whoever sees the donation may see or change it. */
const donationInScope = async (req: Parameters<RequestHandler>[0], donationId: string) =>
  assertInScope(await scopeOf(req), "donation", donationId);

/** Shown inside the portal's own page. The name carries no personal data. */
export function sendProof(res: Response, file: service.ProofFile): void {
  res
    .set({
      "Content-Type": file.mime,
      "Content-Disposition": `inline; filename="payment-proof.${file.mime === "application/pdf" ? "pdf" : "webp"}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    })
    .send(file.body);
}

const presign: RequestHandler = async (req, res) => {
  const { body } = input<ProofPresign>(req);
  res.status(201).json(await presignProof("staff", body));
};

const list: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await donationInScope(req, params.id);
  res.json(await service.listProofs(params.id));
};

const attach: RequestHandler = async (req, res) => {
  const { body, params } = input<ProofAttach, unknown, IdParams>(req);
  await donationInScope(req, params.id);
  res.status(201).json(await service.attachProof(params.id, body.key, actorOf(req)));
};

const file: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, ProofParams>(req);
  await donationInScope(req, params.id);
  const proof = await service.readProof(params.id, params.proofId);
  await recordVisit(req, "donation_proofs", params.proofId);
  sendProof(res, proof);
};

const remove: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, ProofParams>(req);
  await donationInScope(req, params.id);
  await service.deleteProof(params.id, params.proofId, actorOf(req));
  res.status(204).end();
};

/** Mounted at the /v1 root. */
export const donationProofsRouter = Router();
donationProofsRouter.post("/donation-proof-uploads", authorize("donations:write"), validate({ body: proofPresignSchema }), presign);
donationProofsRouter.get("/donations/:id/proofs", authorize("donors:read"), validate({ params: idParamsSchema }), list);
donationProofsRouter.post("/donations/:id/proofs", authorize("donations:write"), validate({ params: idParamsSchema, body: proofAttachSchema }), attach);
donationProofsRouter.get("/donations/:id/proofs/:proofId/file", authorize("donors:read"), validate({ params: proofParamsSchema }), file);
donationProofsRouter.delete("/donations/:id/proofs/:proofId", authorize("donations:write", "records:remove"), validate({ params: proofParamsSchema }), remove);
