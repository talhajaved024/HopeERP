import { createLoader, parseAsBoolean, parseAsString } from "nuqs/server";
import { donorLinkRequestListQuerySchema } from "@hope/shared";
import { pageCursorParams } from "@/lib/page-cursor";

/** URL state of /donors (shared by the server loader and the client `useQueryStates`). */
export const donorSearchParams = {
  q: parseAsString.withDefault(""),
  country: parseAsString.withDefault(""),
  city: parseAsString.withDefault(""),
  /** `?new=1` opens the create sheet (dashboard quick action, command palette). */
  new: parseAsBoolean.withDefault(false),
  ...pageCursorParams,
};

export const loadDonorSearchParams = createLoader(donorSearchParams);

export const requestParams = { status: parseAsString.withDefault("pending"), ...pageCursorParams };
export const loadRequestParams = createLoader(requestParams);
export const requestStatus = (status: string) =>
  donorLinkRequestListQuerySchema.shape.status.safeParse(status).data ?? "pending";
