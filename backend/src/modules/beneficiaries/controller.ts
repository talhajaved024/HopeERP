import type { RequestHandler } from "express";
import type { BeneficiaryCreate, BeneficiaryUpdate } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import { hasPermission } from "../lookups/catalog";
import * as service from "./service";
import { recordRead } from "../audit/reads";

type ProjectParams = { id: string };
type BeneficiaryParams = { id: string; bid: string };

export const list: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, ProjectParams>(req);
  // Contact details are shown only to roles that can edit projects.
  const revealContact = req.user ? await hasPermission(req.user.role, "projects:write") : false;
  const list = await service.listBeneficiaries(params.id, revealContact);
  // Beneficiary contacts are decrypted for this user: record who saw them.
  if (revealContact) await recordRead(req, "VIEW", "beneficiaries", params.id, { contacts: true, projectId: params.id });
  res.json(list);
};

export const create: RequestHandler = async (req, res) => {
  const { body, params } = input<BeneficiaryCreate, unknown, ProjectParams>(req);
  res.status(201).json(await service.createBeneficiary(params.id, body, actorOf(req)));
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<BeneficiaryUpdate, unknown, BeneficiaryParams>(req);
  res.json(await service.updateBeneficiary(params.id, params.bid, body, actorOf(req)));
};

export const remove: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, BeneficiaryParams>(req);
  await service.deleteBeneficiary(params.id, params.bid, actorOf(req));
  res.status(204).end();
};
