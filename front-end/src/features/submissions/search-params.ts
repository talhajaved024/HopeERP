import { createLoader, parseAsString } from "nuqs/server";
import { submissionListQuerySchema } from "@hope/shared";
import { pageCursorParams } from "@/lib/page-cursor";

export const submissionParams = {
  status: parseAsString.withDefault("pending"),
  ...pageCursorParams,
};
export const loadParams = createLoader(submissionParams);
export const parseStatus = (value: string) =>
  submissionListQuerySchema.shape.status.safeParse(value).data ?? "pending";
