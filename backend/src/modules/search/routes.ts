import { Router, type RequestHandler } from "express";
import {
  donorListQuerySchema,
  projectListQuerySchema,
  searchQuerySchema,
  type Permission,
  type SearchResults,
} from "@hope/shared";
import { db } from "../../db/client";
import { unauthorized } from "../../lib/problem";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { permissionsOf } from "../lookups/catalog";
import * as donorsRepo from "../donors/repository";
import * as projectsRepo from "../projects/repository";
import * as receiptsRepo from "../receipts/repository";
import { scopeOf } from "../access/scope";

const TOP = 5;

/**
 * GET /v1/search?q= — the ⌘K palette. Any signed-in user may call it; each kind of record is
 * searched only when the caller's role could list it anyway, so it never widens access.
 */
const search: RequestHandler = async (req, res) => {
  if (!req.user) throw unauthorized();
  const { query } = input<unknown, { q: string }>(req);
  const held = new Set(await permissionsOf(req.user.role));
  const can = (permission: Permission) => held.has(permission);
  const scope = await scopeOf(req);

  const [donors, projects, receipts] = await Promise.all([
    can("donors:read")
      ? donorsRepo.list(db, donorListQuerySchema.parse({ search: query.q, limit: TOP }), undefined, scope)
      : [],
    can("projects:read")
      ? projectsRepo.list(db, projectListQuerySchema.parse({ search: query.q, limit: TOP }), undefined)
      : [],
    can("receipts:issue") ? receiptsRepo.search(db, query.q, TOP, scope) : [],
  ]);

  const results: SearchResults = {
    donors: donors.slice(0, TOP).map((d) => ({ id: d.id, donorCode: d.donorCode, fullName: d.fullName })),
    projects: projects
      .slice(0, TOP)
      .map((p) => ({ id: p.id, projectCode: p.projectCode, title: p.title, status: p.status })),
    receipts: receipts.map((r) => ({
      id: r.id,
      receiptNo: r.receiptNo,
      donorName: r.donorName,
      status: r.status,
      donationId: r.donationId,
    })),
  };
  res.set("Cache-Control", "private, no-store").json(results);
};

/** Mounted at /v1/search. */
export const searchRouter = Router();

searchRouter.get("/", authorize(), validate({ query: searchQuerySchema }), search);
