import type { RequestHandler } from "express";
import type { DonorCreate, DonorListQuery, DonorUpdate } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import * as service from "./service";
import { recordRead } from "../audit/reads";
import { assertOwnsDonor, ownerOf, scopeOf } from "../access/scope";

type IdParams = { id: string };

export const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, DonorListQuery>(req);
  res.json(await service.listDonors(query, await scopeOf(req)));
};

export const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  const donor = await service.getDonor(params.id, await scopeOf(req));
  await recordRead(req, "VIEW", "donors", donor.id);
  res.json(donor);
};

export const create: RequestHandler = async (req, res) => {
  const { body } = input<DonorCreate>(req);
  res.status(201).json(await service.createDonor(body, actorOf(req), ownerOf(req)));
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<DonorUpdate, unknown, IdParams>(req);
  const scope = await scopeOf(req);
  await assertOwnsDonor(scope, params.id);
  res.json(await service.updateDonor(params.id, body, actorOf(req), scope));
};

export const remove: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await assertOwnsDonor(await scopeOf(req), params.id);
  await service.deleteDonor(params.id, actorOf(req));
  res.status(204).end();
};

export const timeline: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json(await service.getTimeline(params.id, await scopeOf(req)));
};
