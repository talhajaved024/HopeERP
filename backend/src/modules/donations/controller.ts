import type { Request, RequestHandler } from "express";
import {
  IDEMPOTENCY_HEADER,
  type DonationCreate,
  type DonationListQuery,
  type DonationUpdate,
} from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import * as service from "./service";
import { recordRead } from "../audit/reads";
import { forbidden } from "../../lib/problem";
import { hasPermission, isSuperRole } from "../lookups/catalog";
import { PAYMENT_WRITE } from "../payments/service";
import { assertInScope, ownerOf, scopeOf } from "../access/scope";

type IdParams = { id: string };
type IdempotencyHeaders = { [IDEMPOTENCY_HEADER]: string };

/** Whether the caller may see a super admin's name (only another super admin may). */
const viewerIsSuper = async (req: Request): Promise<boolean> => (req.user ? isSuperRole(req.user.role) : false);

export const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, DonationListQuery>(req);
  res.json(await service.listDonations(query, await scopeOf(req), await viewerIsSuper(req)));
};

export const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "donation", params.id);
  const donation = await service.getDonation(params.id, await viewerIsSuper(req));
  await recordRead(req, "VIEW", "donations", params.id);
  res.json(donation);
};

export const create: RequestHandler = async (req, res) => {
  const { body, headers } = input<DonationCreate, unknown, unknown, IdempotencyHeaders>(req);
  // Choosing a project allocates the donation to it, which is its own permission.
  if (body.projectId && !(req.user && (await hasPermission(req.user.role, "allocations:write")))) {
    throw forbidden("You may record donations but not allocate them to projects");
  }
  // A first payment is a ledger entry: the same permission as POST /donations/:id/payments
  // (security assessment SEC-001). Checked before the transaction, so nothing is written.
  if (body.payment && !(req.user && (await hasPermission(req.user.role, PAYMENT_WRITE)))) {
    throw forbidden("You may record donations but not payments");
  }
  const result = await service.createDonation(body, headers[IDEMPOTENCY_HEADER], actorOf(req), ownerOf(req), await viewerIsSuper(req));
  res.status(result.replayed ? 200 : 201).json(result.donation);
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<DonationUpdate, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "donation", params.id);
  res.json(await service.updateDonation(params.id, body, actorOf(req), await viewerIsSuper(req)));
};
