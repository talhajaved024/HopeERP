/**
 * Creates the file bucket and its CORS rule (the portal's origin may PUT and GET) on a self-hosted file store
 * (the VPS's versitygw over /opt/hope-erp/files). Production never creates buckets by itself (prepareStorage), so
 * the deployment runs this once at installation and again on every release (deploy/hostinger/update.sh). Idempotent.
 *
 *   docker compose … run --rm -T --no-deps api-a dist/prepare-storage.js
 */
import { EnvError, getEnv } from "../src/config/env";

let env;
try {
  env = getEnv();
} catch (err) {
  console.error(err instanceof EnvError ? err.message : err);
  process.exit(1);
}

const { getStorage, S3Storage } = await import("../src/lib/storage");
const storage = getStorage();
if (!(storage instanceof S3Storage)) {
  console.error("S3_* is not configured: there is no file store to prepare.");
  process.exit(1);
}
try {
  await storage.ensureBucket(env.corsOrigins);
  console.log(`File bucket ready; uploads allowed from ${env.corsOrigins.join(", ")}.`);
} catch (err) {
  console.error("Could not prepare the file store:", (err as Error).message);
  process.exit(1);
}
