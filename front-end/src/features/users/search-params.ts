import { createLoader, parseAsBoolean, parseAsString } from "nuqs/server";
import { pageCursorParams } from "@/lib/page-cursor";

/** URL state of /admin/users (shared by the server loader and the client `useQueryStates`). */
export const userSearchParams = {
  q: parseAsString.withDefault(""),
  role: parseAsString.withDefault(""),
  /** "active" | "inactive" | "" */
  status: parseAsString.withDefault(""),
  /** `?new=true` opens the Invite user sheet. */
  new: parseAsBoolean.withDefault(false),
  ...pageCursorParams,
};

export const loadUserSearchParams = createLoader(userSearchParams);
