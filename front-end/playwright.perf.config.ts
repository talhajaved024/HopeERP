import { defineConfig, devices } from "@playwright/test";

const API_PORT = 8190;
const PORTAL_PORT = 3190;
const PORTAL_ORIGIN = `http://localhost:${PORTAL_PORT}`;

/**
 * Performance budgets (docs/01-frontend.md §1), measured on the PRODUCTION build:
 * `npm run test:perf`. Same disposable API as the end-to-end tests, but the portal is built
 * and served with `next start`, because a dev server says nothing about bundle size or speed.
 */
export default defineConfig({
  testDir: "./perf",
  globalTeardown: "./e2e/teardown.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  reporter: [["list"]],
  use: { baseURL: PORTAL_ORIGIN, ...devices["Desktop Chrome"] },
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
      env: { API_INTERNAL_URL: `http://localhost:${API_PORT}/v1`, PORTAL_ORIGIN, NEXT_TELEMETRY_DISABLED: "1" },
    },
  ],
});
