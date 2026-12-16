import { createLoader, parseAsBoolean, parseAsString, parseAsStringLiteral } from "nuqs/server";
import { pageCursorParams } from "@/lib/page-cursor";

export const PROJECT_VIEWS = ["table", "board", "map"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

/** URL state of /projects (shared by the server loader and the client `useQueryStates`). */
export const projectSearchParams = {
  q: parseAsString.withDefault(""),
  status: parseAsString.withDefault(""),
  area: parseAsString.withDefault(""),
  type: parseAsString.withDefault(""),
  view: parseAsStringLiteral(PROJECT_VIEWS).withDefault("table"),
  /** `?new=1` opens the create sheet (dashboard quick action, command palette). */
  new: parseAsBoolean.withDefault(false),
  ...pageCursorParams,
};

export const loadProjectSearchParams = createLoader(projectSearchParams);
