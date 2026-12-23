import type { Server } from "node:http";
import { EnvError, getEnv } from "./config/env";

// Configuration is validated before anything else is imported: invalid config must stop the
// process (non-zero exit) rather than surface later as a runtime failure.
try {
  getEnv();
} catch (err) {
  console.error(err instanceof EnvError ? err.message : err);
  process.exit(1);
}

const env = getEnv();
const { logger } = await import("./lib/logger");
const { assertKeysUsable } = await import("./lib/tokens");
const { createApp } = await import("./app");
const { pool } = await import("./db/client");
const { closeRateLimitStore, initRateLimitStore } = await import("./middleware/rate-limit");
const { closeQueues, drainJobs, scheduleRepeating } = await import("./jobs/queue");
const { closeBrowser } = await import("./lib/browser-pool");
const { prepareStorage } = await import("./lib/storage");
const { SWEEP_EVERY_MS } = await import("./modules/impersonations/service");
const { startSecurityMonitor, stopSecurityMonitor } = await import("./modules/security/monitor");
const { startNotificationStream, stopNotificationStream } = await import("./modules/notifications/stream");

try {
  await assertKeysUsable();
} catch (err) {
  logger.fatal({ err }, "JWT keys are not a usable Ed25519 key pair");
  process.exit(1);
}

if (env.valkeyUrl) {
  const connected = await initRateLimitStore();
  logger.info({ connected }, "rate-limit store (Valkey)");
  logger.info("background jobs are queued for the worker process (npm run worker)");
} else {
  logger.warn(
    "VALKEY_URL is not set: rate limits are kept in process memory and background jobs run inside the API",
  );
}

const storage = await prepareStorage();
if (storage !== "ready") {
  logger.warn({ storage }, "object storage is not available: receipts cannot be generated");
}

// Dashboard figures: refresh the materialized view now and every 10 minutes (03-database §5).
try {
  await scheduleRepeating("maintenance", "refresh-dashboard", 10 * 60_000, { task: "refresh-dashboard" });
} catch (err) {
  logger.warn({ err }, "could not schedule the dashboard refresh; figures may be stale");
}
// Impersonation views that stopped without "End impersonation" get their end recorded.
try {
  await scheduleRepeating("maintenance", "sweep-impersonations", SWEEP_EVERY_MS, { task: "sweep-impersonations" });
} catch (err) {
  logger.warn({ err }, "could not schedule the impersonation sweep");
}
// Security monitoring: blocked addresses in memory (refreshed every 10 s); old events purged.
await startSecurityMonitor();
try {
  await scheduleRepeating("maintenance", "security-maintenance", 60 * 60_000, { task: "security-maintenance" });
} catch (err) {
  logger.warn({ err }, "could not schedule the security maintenance");
}

// Live notifications: one LISTEN connection; notifications older than 90 days are purged.
await startNotificationStream();
try {
  await scheduleRepeating("maintenance", "purge-notifications", 60 * 60_000, { task: "purge-notifications" });
} catch (err) {
  logger.warn({ err }, "could not schedule the notification purge");
}
// Browser uploads that were never saved (still in quarantine/ after a day) are deleted.
try {
  const { SWEEP_EVERY_MS: UPLOAD_SWEEP_MS } = await import("./lib/quarantine-sweep");
  await scheduleRepeating("maintenance", "purge-uploads", UPLOAD_SWEEP_MS, { task: "purge-uploads" });
} catch (err) {
  logger.warn({ err }, "could not schedule the abandoned-upload sweep");
}
// WhatsApp messages to project donors that had to wait (a limit, a disconnected number) are tried again.
try {
  await scheduleRepeating("whatsapp", "send-waiting", 60_000, {});
} catch (err) {
  logger.warn({ err }, "could not schedule the waiting WhatsApp messages");
}
// Submissions rejected more than 90 days ago are deleted, with their payment proof.
try {
  await scheduleRepeating("maintenance", "purge-submissions", 6 * 60 * 60_000, { task: "purge-submissions" });
} catch (err) {
  logger.warn({ err }, "could not schedule the purge of rejected submissions");
}

const server: Server = createApp().listen(env.port, () => {
  logger.info({ port: env.port, env: env.nodeEnv }, "HOPE ERP API listening");
});

server.on("error", (err) => {
  logger.fatal({ err }, "HTTP server failed to start");
  process.exit(1);
});

// Timeouts (OWASP A10): no request may hold a connection open indefinitely.
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 65_000;

// A crash must always leave a reason in the log before the process exits.
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "uncaught exception; exiting");
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  logger.fatal({ err: reason }, "unhandled promise rejection; exiting");
  process.exit(1);
});

let shuttingDown = false;

/** SIGTERM/SIGINT: stop accepting, let in-flight requests drain, then close pool and stores. */
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutting down");

  const force = setTimeout(() => {
    logger.error("graceful shutdown timed out; exiting");
    process.exit(1);
  }, 15_000);
  force.unref();

  // Open event streams would otherwise hold server.close() until they time out.
  await stopNotificationStream();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeIdleConnections();
  });
  // In-process jobs (no Valkey) finish before the pool closes; queued ones stay in Valkey.
  await stopSecurityMonitor();
  await drainJobs();
  await closeQueues();
  await closeBrowser();
  await closeRateLimitStore();
  await pool.end();
  logger.info("shutdown complete");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
