import { execFileSync } from "node:child_process";

/**
 * Playwright stops its web servers by killing the process tree, which gives the disposable API
 * no chance to remove its PostgreSQL container. Remove it here (the name is fixed in
 * backend/scripts/e2e-api.ts); a run that crashed earlier is cleaned up at the next start.
 */
export default function globalTeardown(): void {
  try {
    execFileSync("docker", ["rm", "-f", "hope-e2e-postgres"], { stdio: "ignore" });
  } catch {
    /* already gone */
  }
}
