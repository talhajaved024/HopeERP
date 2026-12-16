import { createLoader, parseAsBoolean, parseAsString } from "nuqs/server";
import { pageCursorParams } from "@/lib/page-cursor";

/** URL state of /receipts (shared by the server loader and the client `useQueryStates`). */
export const receiptSearchParams = {
  status: parseAsString.withDefault(""),
  donationId: parseAsString.withDefault(""),
  /** `?new=1` opens the issue dialog (dashboard quick action, command palette). */
  new: parseAsBoolean.withDefault(false),
  whatsapp: parseAsString,
  ...pageCursorParams,
};

export const loadReceiptSearchParams = createLoader(receiptSearchParams);
