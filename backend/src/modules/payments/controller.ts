import type { RequestHandler } from "express";
import { IDEMPOTENCY_HEADER, type PaymentCreate, type PaymentListQuery, type PaymentReverse, type PaymentUpdate } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import * as service from "./service";
import { assertInScope, scopeOf } from "../access/scope";

type IdParams = { id: string };
type IdempotencyHeaders = { [IDEMPOTENCY_HEADER]: string };

export const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, PaymentListQuery>(req);
  res.json(await service.listPayments(query, await scopeOf(req)));
};

export const record: RequestHandler = async (req, res) => {
  const { body, params, headers } = input<PaymentCreate, unknown, IdParams, IdempotencyHeaders>(req);
  await assertInScope(await scopeOf(req), "donation", params.id);
  const { result, replayed } = await service.recordPayment(params.id, body, headers[IDEMPOTENCY_HEADER], actorOf(req));
  res.status(replayed ? 200 : 201).json(result);
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<PaymentUpdate, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "payment", params.id);
  res.json(await service.updatePayment(params.id, body, actorOf(req)));
};

export const reverse: RequestHandler = async (req, res) => {
  const { body, params } = input<PaymentReverse, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "payment", params.id);
  res.json(await service.reversePayment(params.id, body, actorOf(req)));
};
