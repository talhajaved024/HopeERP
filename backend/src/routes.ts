import { idParamsSchema } from "@hope/shared";
import { actorOf } from "./middleware/actor";
import { authorize } from "./middleware/authorize";
import { input, validate } from "./middleware/validate";
import { forbidden, unauthorized } from "./lib/problem";
import * as views from "./modules/impersonations/service";
import { Router } from "express";
import { allocationsRouter } from "./modules/allocations/routes";
import { announcementsRouter } from "./modules/announcements/routes";
import { authRouter } from "./modules/auth/routes";
import { beneficiariesRouter } from "./modules/beneficiaries/routes";
import { campaignsRouter } from "./modules/campaigns/routes";
import { donationFormLinkRouter, donationFormRouter, donationSubmissionsRouter } from "./modules/donation-form/routes";
import { donationMediaRouter } from "./modules/donation-media/routes";
import { donationProofsRouter } from "./modules/donation-proofs/routes";
import { donationsRouter } from "./modules/donations/routes";
import { donorLinkRequestsRouter, donorPortalAccessRouter } from "./modules/donor-access/routes";
import { donorPortalRouter } from "./modules/donor-portal/routes";
import { DONATION_FORM_API, DONOR_API_PREFIX, VENDOR_API_PREFIX } from "@hope/shared";
import { donorsRouter } from "./modules/donors/routes";
import { auditRouter } from "./modules/audit/routes";
import { dashboardRouter } from "./modules/dashboard/routes";
import { exportsRouter } from "./modules/exports/routes";
import { imagesRouter } from "./modules/images/routes";
import { importsRouter } from "./modules/imports/routes";
import { searchRouter } from "./modules/search/routes";
import { jobsRouter } from "./modules/jobs/routes";
import { adminLookupsRouter } from "./modules/lookups/admin";
import { lookupsRouter } from "./modules/lookups/routes";
import { notificationsRouter } from "./modules/notifications/routes";
import { securityRouter } from "./modules/security/routes";
import { reportsRouter } from "./modules/reports/routes";
import { paymentsRouter } from "./modules/payments/routes";
import { projectsRouter } from "./modules/projects/routes";
import { projectSeriesRouter } from "./modules/projects/series";
import { receiptsRouter } from "./modules/receipts/routes";
import { usersRouter } from "./modules/users/routes";
import { rolesRouter } from "./modules/roles/routes";
import { mediaReviewRouter } from "./modules/media-review/routes";
import { projectMessagesRouter } from "./modules/project-messages/routes";
import { vendorPortalRouter } from "./modules/vendor-portal/routes";
import { vendorsRouter } from "./modules/vendors/routes";

/** Everything under /v1. Every route here must declare authorize()/publicRoute() and validate(). */
export function buildV1Router(): Router {
  const v1 = Router();
  const manage = () => authorize("users:manage");
  const id = validate({ params: idParamsSchema });
  v1.post("/admin/users/:id/impersonate", manage(), id, async (req, res) => {
    if (!req.user) throw unauthorized();
    res.status(201).json(await views.start(req.user, input<unknown, unknown, { id: string }>(req).params.id, actorOf(req)));
  });
  v1.post("/view-as/:id/end", manage(), id, async (req, res) => {
    if (!req.user) throw unauthorized();
    await views.end(req.user, input<unknown, unknown, { id: string }>(req).params.id, actorOf(req));
    res.status(204).end();
  });
  // The bell is always the signed-in person's own, so it is not reachable inside a view.
  v1.use("/notifications", notificationsRouter);
  // Donors sign in with their own accounts and cookies; nothing below accepts a donor session,
  // and the donor routes accept no staff session (and are not reachable inside a view).
  v1.use(DONOR_API_PREFIX, donorPortalRouter);
  // Vendors too: their own accounts and cookies, only the projects given to them.
  v1.use(VENDOR_API_PREFIX, vendorPortalRouter);
  // The public donation form (`/give/<token>`): the link is the credential, whoever is signed in.
  v1.use(DONATION_FORM_API, donationFormRouter);
  const business = Router();
  // A view runs the normal routes as the viewed user. Writes are allowed only in a super user's
  // view, and are recorded under the super user (actorOf); the viewed user's own sign-in,
  // password, two-step setup and sessions are never reachable from a view.
  v1.use("/view-as/:id", manage(), id, async (req, res, next) => {
    if (!req.user) throw unauthorized();
    const read = req.method === "GET" || req.method === "HEAD";
    if (/^\/auth(?:\/|$)/i.test(req.path) && !(read && req.path === "/auth/me"))
      throw forbidden("The viewed user's sign-in and sessions cannot be changed here.");
    req.user = await views.resolve(req.user, input<unknown, unknown, { id: string }>(req).params.id);
    if (!read && !req.user.viewAs?.canWrite) throw forbidden("Impersonation is read-only.");
    res.set("Cache-Control", "private, no-store");
    next();
  }, business);
  v1.use(business);
  business.use("/auth", authRouter);
  business.use("/donors", donorsRouter);
  business.use("/donors", donorPortalAccessRouter);
  business.use("/donation-form-link", donationFormLinkRouter);
  business.use("/donation-submissions", donationSubmissionsRouter);
  business.use("/donor-link-requests", donorLinkRequestsRouter);
  business.use("/campaigns", campaignsRouter);
  business.use("/donations", donationsRouter);
  business.use("/projects", projectsRouter);
  business.use("/vendors", vendorsRouter);
  business.use("/allocations", allocationsRouter);
  business.use("/receipts", receiptsRouter);
  business.use("/jobs", jobsRouter);
  business.use("/lookups", lookupsRouter);
  business.use("/dashboard", dashboardRouter);
  business.use("/search", searchRouter);
  business.use("/exports", exportsRouter);
  business.use("/imports", importsRouter);
  business.use("/admin/audit", auditRouter);
  business.use("/security", securityRouter);
  business.use("/admin/users", usersRouter);
  business.use("/admin/lookups", adminLookupsRouter);
  business.use("/admin/project-series", projectSeriesRouter);
  business.use("/admin/roles", rolesRouter);
  business.use("/announcements", announcementsRouter);
  business.use("/", paymentsRouter);
  business.use("/", beneficiariesRouter);
  business.use("/", imagesRouter);
  business.use("/", mediaReviewRouter);
  business.use("/", projectMessagesRouter);
  business.use("/", donationMediaRouter);
  business.use("/", donationProofsRouter);
  business.use("/", reportsRouter);
  return v1;
}
