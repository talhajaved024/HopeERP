import { createLoader, parseAsBoolean, parseAsString } from "nuqs/server";
import { pageCursorParams } from "@/lib/page-cursor";

/** URL state of /donations (shared by the server loader and the client `useQueryStates`). */
export const donationSearchParams = {
  status: parseAsString.withDefault(""),
  from: parseAsString.withDefault(""),
  to: parseAsString.withDefault(""),
  /** Record No (exact). */
  no: parseAsString.withDefault(""),
  source: parseAsString.withDefault(""),
  /** `?new=true` opens the New donation sheet. */
  new: parseAsBoolean.withDefault(false),
  ...pageCursorParams,
};

export const loadDonationSearchParams = createLoader(donationSearchParams);
