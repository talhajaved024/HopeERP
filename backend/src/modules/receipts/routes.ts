import { Router } from "express";
import {
  idParamsSchema,
  receiptIssueSchema,
  receiptListQuerySchema,
  receiptVoidSchema,
  receiptWhatsappSendSchema,
} from "@hope/shared";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as controller from "./controller";

/** Mounted at /v1/receipts. There is no DELETE: receipts are voided with a reason. */
export const receiptsRouter = Router();

receiptsRouter.get(
  "/",
  authorize("receipts:issue"),
  validate({ query: receiptListQuerySchema }),
  controller.list,
);
receiptsRouter.post(
  "/",
  authorize("receipts:issue"),
  validate({ body: receiptIssueSchema }),
  controller.issue,
);
receiptsRouter.get(
  "/:id",
  authorize("receipts:issue"),
  validate({ params: idParamsSchema }),
  controller.get,
);
receiptsRouter.post(
  "/:id/email",
  authorize("receipts:issue"),
  validate({ params: idParamsSchema }),
  controller.email,
);
/** Sending to the donor on WhatsApp: what the send window shows, then the send itself. */
receiptsRouter.get(
  "/:id/whatsapp",
  authorize("receipts:issue"),
  validate({ params: idParamsSchema }),
  controller.whatsappPreview,
);
receiptsRouter.post(
  "/:id/whatsapp",
  authorize("receipts:issue"),
  validate({ params: idParamsSchema, body: receiptWhatsappSendSchema }),
  controller.whatsapp,
);
receiptsRouter.post(
  "/:id/void",
  authorize("receipts:void"),
  validate({ params: idParamsSchema, body: receiptVoidSchema }),
  controller.voidReceipt,
);
receiptsRouter.get(
  "/:id/download",
  authorize("receipts:issue"),
  validate({ params: idParamsSchema }),
  controller.download,
);
receiptsRouter.get(
  "/:id/preview",
  authorize("receipts:issue"),
  validate({ params: idParamsSchema }),
  controller.preview,
);
