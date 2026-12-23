import cookieParser from "cookie-parser";
import cors from "cors";
import { sql } from "drizzle-orm";
import express, { type Express } from "express";
import helmet from "helmet";
import { IMPORT_MAX_BYTES } from "@hope/shared";
import { getEnv } from "./config/env";
import { db } from "./db/client";
import { authenticate } from "./middleware/authenticate";
import { csrf } from "./middleware/csrf";
import { errorHandler, notFound } from "./middleware/error";
import { globalLimiter } from "./middleware/rate-limit";
import { requestContext } from "./middleware/request-context";
import { inspectAuthPayload, securityGuard } from "./modules/security/monitor";
import { buildV1Router } from "./routes";

/**
 * Builds the Express app. The middleware order is fixed by docs/02-backend.md §4 — do not
 * reorder it.
 */
export function createApp(): Express {
  const env = getEnv();
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // 1. request id + logger
  app.use(requestContext);

  // 2. security headers — this is a JSON API, so nothing may be loaded or framed
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      strictTransportSecurity: { maxAge: 63_072_000, includeSubDomains: true, preload: true },
    }),
  );

  // 3. CORS — explicit allow-list, credentials on
  app.use(
    cors({
      origin: env.corsOrigins,
      credentials: true,
      methods: ["GET", "POST", "PATCH", "DELETE"],
    }),
  );

  // Liveness/readiness for the orchestrator: no session, not rate limited.
  app.get("/healthz", async (_req, res) => {
    try {
      await db.execute(sql`SELECT 1`);
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  // 4a. blocked addresses are refused before anything else (in-memory check); every request's
  //     outcome is classified for security monitoring after its response has been sent.
  app.use(securityGuard);

  // 4. global rate limit (300/min per user, or per IP when anonymous)
  app.use(globalLimiter);

  // 5. body + cookies
  // The spreadsheet import is the one endpoint that takes a file body: CSV text, up to 5 MB.
  app.use("/v1/imports/spreadsheet", express.text({ type: "text/csv", limit: IMPORT_MAX_BYTES }));
  app.use(express.json({ limit: "100kb", strict: true }));
  app.use(cookieParser(env.cookieSecret));
  // 5a. attack payloads in the public sign-in fields block the sender at once
  app.use("/v1/auth", inspectAuthPayload);
  app.use("/v1/donor-portal/auth", inspectAuthPayload);
  app.use("/v1/vendor-portal/auth", inspectAuthPayload);

  // 6. authentication (sets req.user; never rejects)
  app.use(authenticate);

  // 7. CSRF on state-changing requests
  app.use(csrf);

  // 8. routes — each declares authorize(...) then validate({...})
  app.use("/v1", buildV1Router());

  // 9. fallthrough
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
