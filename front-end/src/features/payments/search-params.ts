import { createLoader, parseAsBoolean, parseAsString } from "nuqs/server";
import { pageCursorParams } from "@/lib/page-cursor";

/** URL state of /payments (shared by the server loader and the client `useQueryStates`). */
export const paymentSearchParams = {
  method: parseAsString.withDefault(""),
  from: parseAsString.withDefault(""),
  to: parseAsString.withDefault(""),
  /** `?new=true` opens the Record payment dialog. */
  new: parseAsBoolean.withDefault(false),
  ...pageCursorParams,
};

export const loadPaymentSearchParams = createLoader(paymentSearchParams);
