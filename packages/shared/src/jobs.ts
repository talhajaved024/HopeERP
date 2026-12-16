import { z } from "zod";
import type { JobState } from "./constants";


/** `<queue>.<id>` as returned by the endpoints that queue background work. */
export const jobParamsSchema = z.object({
  id: z
    .string()
    .min(3)
    .max(120)
    .regex(/^[a-z-]+\.[A-Za-z0-9-]+$/, "Invalid job id"),
});

/** GET /jobs/:id */
export interface JobStatus {
  id: string;
  state: JobState;
  /** 0–100. */
  progress: number;
  result?: unknown;
  error?: string;
}
