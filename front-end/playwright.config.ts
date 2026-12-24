import { defineConfig, devices } from "@playwright/test";

const API_PORT = 8190;
const PORTAL_PORT = 3190;
const PORTAL_ORIGIN = `http://localhost:${PORTAL_PORT}`;
/** GitHub's machines have 2 processors and are slower than a PC: wait longer there. */
const PACE = process.env.CI ? 3 : 1; // Keep equal to PACE in e2e/helpers.ts.
/** A folder of its own, so that a running `npm run dev` keeps its files. */
const NEXT_DIST_DIR = process.env.NEXT_DIST_DIR ?? ".next/e2e";

/**
 * Browser end-to-end tests. `npm run test:e2e` starts a disposable API (its own PostgreSQL
 * container, seeded test users — see backend/scripts/e2e-api.ts) and a portal on separate ports, so it
 * never collides with, or writes to, the development stack. The portal is built and served as on the live
 * site: a dev server builds each page during the test, which made slow machines fail.
 * Needs Docker Desktop running.
 */
export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/teardown.ts",
  // One shared database and single-use TOTP codes: run the files in order, one at a time.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000 * PACE,
  expect: { timeout: 15_000 * PACE },
  reporter: [["list"]],
  use: {
    baseURL: PORTAL_ORIGIN,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "npm run e2e:api -w backend",
      cwd: "..",
      url: `http://localhost:${API_PORT}/healthz`,
      timeout: 240_000,
      reuseExistingServer: false,
      env: { E2E_API_PORT: String(API_PORT), E2E_PORTAL_ORIGIN: PORTAL_ORIGIN },
    },
    {
      command: `npm run build && npx next start --port ${PORTAL_PORT}`,
      url: `${PORTAL_ORIGIN}/login`,
      timeout: 420_000,
      reuseExistingServer: false,
      env: { API_INTERNAL_URL: `http://localhost:${API_PORT}/v1`, PORTAL_ORIGIN, NEXT_DIST_DIR, NEXT_TELEMETRY_DISABLED: "1" },
    },
  ],
});
