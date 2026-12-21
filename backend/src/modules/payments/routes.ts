import { Router } from "express";
import { z } from "zod";
import {
  IDEMPOTENCY_HEADER,
  idParamsSchema,
  paymentCreateSchema,
  paymentListQuerySchema,
  paymentReverseSchema,
  paymentUpdateSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";
import { PAYMENT_WRITE } from "./service";

/** One key per opened payment form: a retry of that form records nothing new. */
const idempotencyHeadersSchema = z.object({
  [IDEMPOTENCY_HEADER]: z.uuid("Idempotency-Key header must be a UUID"),
});

/** Mounted at the /v1 root: payments are created under a donation but reversed by their own id. */
export const paymentsRouter = Router();

paymentsRouter.get(
  "/payments",
  authorize("donors:read"),
  validate({ query: paymentListQuerySchema }),
  controller.list,
);
paymentsRouter.post(
  "/donations/:id/payments",
  authorize(PAYMENT_WRITE),
  validate({ params: idParamsSchema, headers: idempotencyHeadersSchema, body: paymentCreateSchema }),
  controller.record,
);
paymentsRouter.patch(
  "/payments/:id",
  authorize(PAYMENT_WRITE),
  validate({ params: idParamsSchema, body: paymentUpdateSchema }),
  controller.update,
);
paymentsRouter.post(
  "/payments/:id/reverse",
  authorize("payments:reverse"),
  validate({ params: idParamsSchema, body: paymentReverseSchema }),
  controller.reverse,
);
