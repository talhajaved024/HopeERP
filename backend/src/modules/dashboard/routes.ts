import { Router, type RequestHandler } from "express";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import * as service from "./service";
import { scopeOf } from "../access/scope";

const summary: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "private, no-store").json(await service.getSummary(await scopeOf(req)));
};

/** Mounted at /v1/dashboard. */
export const dashboardRouter = Router();

dashboardRouter.get("/summary", authorize("donors:read"), validate({}), summary);
