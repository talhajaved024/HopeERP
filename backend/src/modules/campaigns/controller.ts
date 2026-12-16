import type { RequestHandler } from "express";
import type { CampaignCreate, CampaignUpdate } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import * as service from "./service";

export const list: RequestHandler = async (_req, res) => {
  res.json({ data: await service.listCampaigns() });
};

export const create: RequestHandler = async (req, res) => {
  const { body } = input<CampaignCreate>(req);
  res.status(201).json(await service.createCampaign(body, actorOf(req)));
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<CampaignUpdate, unknown, { id: string }>(req);
  res.json(await service.updateCampaign(params.id, body, actorOf(req)));
};
