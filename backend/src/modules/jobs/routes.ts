import { Router, type RequestHandler } from "express";
import { jobParamsSchema, type JobStatus } from "@hope/shared";
import { getJobStatus } from "../../jobs/queue";
import { notFound, unauthorized } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";

/**
 * GET /v1/jobs/:id — progress of background work (receipt PDF, email…). A job is visible only
 * to the user who started it; anyone else gets the same 404 as for an unknown id.
 */
const get: RequestHandler = async (req, res) => {
  if (!req.user) throw unauthorized();
  const { params } = input<unknown, unknown, { id: string }>(req);
  const job = await getJobStatus(params.id);
  // Jobs are owned by the actor, which is the super user while they act in another portal.
  if (!job || job.ownerId !== actorOf(req).id) throw notFound("Job");
  const { ownerId: _ownerId, ...status } = job;
  res.set("Cache-Control", "no-store").json(status satisfies JobStatus);
};

export const jobsRouter = Router();

jobsRouter.get("/:id", authorize(), validate({ params: jobParamsSchema }), get);
