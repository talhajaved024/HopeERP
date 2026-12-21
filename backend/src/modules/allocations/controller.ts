import type { RequestHandler } from "express";
import type { AllocationCreate, AllocationListQuery, AllocationUpdate } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import * as service from "./service";
import { assertInScope, scopeOf } from "../access/scope";
import { hasPermission } from "../lookups/catalog";

type IdParams = { id: string };

export const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, AllocationListQuery>(req);
  res.json(await service.listAllocations(query, await scopeOf(req)));
};

export const create: RequestHandler = async (req, res) => {
  const { body } = input<AllocationCreate>(req);
  await assertInScope(await scopeOf(req), "donation", body.donationId);
  res.status(201).json(await service.createAllocation(body, actorOf(req)));
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<AllocationUpdate, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "allocation", params.id);
  const mayReduce = req.user ? await hasPermission(req.user.role, "allocations:reduce") : false;
  res.json(await service.updateAllocation(params.id, body, actorOf(req), mayReduce));
};
