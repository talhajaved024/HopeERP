import { Router, type RequestHandler } from "express";
import { ASSISTANT_MANAGER_ROLE, type Lookups } from "@hope/shared";
import { unauthorized } from "../../lib/problem";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import { getCatalog, isSuperRole } from "./catalog";

/**
 * GET /v1/lookups — the lists the portal shows (roles, payment methods, status labels).
 * The super admin role is listed only for a super admin: everyone else never sees it. Assistant Manager
 * is left out: it is an appointment, not a role to choose for a user.
 */
const get: RequestHandler = async (req, res) => {
  if (!req.user) throw unauthorized();
  const [catalog, isSuper] = await Promise.all([getCatalog(), isSuperRole(req.user.role)]);
  const body: Lookups = {
    roles: catalog.roleList
      .filter((r) => (isSuper || !r.isSuper) && r.code !== ASSISTANT_MANAGER_ROLE)
      .map(({ code, label, description, mfaRequired, isSuper: superRole, dataScope }) => ({ code, label, description, mfaRequired, isSuper: superRole, dataScope })),
    paymentMethods: [...catalog.paymentMethods],
    projectNames: [...catalog.projectNames],
    projectTypes: [...catalog.projectTypes],
    donationSources: [...catalog.donationSources],
    statuses: Object.fromEntries(Object.entries(catalog.statuses).map(([kind, list]) => [kind, [...list]])) as Lookups["statuses"],
  };
  res.set("Cache-Control", "private, no-store").json(body);
};

export const lookupsRouter = Router();

lookupsRouter.get("/", authorize(), validate({}), get);
