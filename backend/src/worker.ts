import { EnvError, getEnv } from "./config/env";

// Same rule as server.ts: invalid configuration stops the process before anything else loads.
try {
  getEnv();
} catch (err) {
  console.error(err instanceof EnvError ? err.message : err);
  process.exit(1);
}

const env = getEnv();
const { logger } = await import("./lib/logger");
const { pool } = await import("./db/client");
const { closeBrowser } = await import("./lib/browser-pool");
const { prepareStorage } = await import("./lib/storage");
const { closeQueues, startWorkers } = await import("./jobs/queue");

/**
 * Background worker process (docs/02-backend.md §2): receipt PDFs and email. Run alongside the
 * API with `npm run worker`. It needs Valkey — without VALKEY_URL the API runs jobs itself.
 */
if (!env.valkeyUrl) {
  logger.fatal("VALKEY_URL is not set: there is no queue to work on (the API runs jobs in-process)");
  process.exit(1);
}

logger.info({ storage: await prepareStorage() }, "object storage");
await startWorkers();
logger.info({ env: env.nodeEnv }, "HOPE ERP worker started");

process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "uncaught exception; exiting");
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  logger.fatal({ err: reason }, "unhandled promise rejection; exiting");
  process.exit(1);
});

let shuttingDown = false;

/** SIGTERM/SIGINT: finish the jobs in hand, then close the browser, queues and pool. */
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "worker shutting down");
  const force = setTimeout(() => {
    logger.error("graceful shutdown timed out; exiting");
    process.exit(1);
  }, 30_000);
  force.unref();

  await closeQueues();
  await closeBrowser();
  await pool.end();
  logger.info("worker shutdown complete");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
