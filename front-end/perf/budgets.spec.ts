import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../e2e/helpers";

/**
 * Budgets from docs/01-frontend.md §1, checked on the production build:
 *   - initial JavaScript ≤ 170 kB gzip per route
 *   - CLS < 0.05
 *   - LCP < 2.0 s
 * LCP here is measured on this machine without network throttling, so it is a sanity check of
 * the build, not the "p75 on 4G" field figure — that needs Lighthouse / real-user data.
 */
const JS_BUDGET_KB = 170;
const CLS_BUDGET = 0.05;
const LCP_BUDGET_MS = 2000;

const ROUTES = ["/dashboard", "/donors", "/donations", "/payments", "/projects", "/vendors", "/allocations", "/receipts", "/reports", "/admin/users", "/admin/lookups", "/admin/audit", "/admin/import"];

interface Measurement {
  route: string;
  jsKb: number;
  scripts: number;
  lcpMs: number;
  cls: number;
}

async function measure(page: Page, route: string): Promise<Measurement> {
  await page.goto(route, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  const result = await page.evaluate(
    () =>
      new Promise<{ jsBytes: number; scripts: number; lcpMs: number; cls: number }>((resolve) => {
        let lcpMs = 0;
        let cls = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) lcpMs = Math.max(lcpMs, entry.startTime);
        }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
            if (!entry.hadRecentInput) cls += entry.value;
          }
        }).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => {
          const scripts = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter(
            (r) => r.initiatorType === "script" || /\.m?js(\?|$)/.test(r.name),
          );
          // encodedBodySize is the size on the wire: gzip, as served by `next start`.
          if (new URLSearchParams(location.search).has("perf-detail") || (window as { __perfDetail?: boolean }).__perfDetail) {
            console.log(
              "PERF-DETAIL " +
                location.pathname +
                " " +
                scripts
                  .map((r) => `${r.name.split("/").pop()?.slice(0, 14)}=${Math.round(r.encodedBodySize / 1024)}`)
                  .sort((a, b) => Number(b.split("=")[1]) - Number(a.split("=")[1]))
                  .join(" "),
            );
          }
          resolve({ jsBytes: scripts.reduce((sum, r) => sum + r.encodedBodySize, 0), scripts: scripts.length, lcpMs, cls });
        }, 500);
      }),
  );
  return { route, jsKb: Math.round(result.jsBytes / 102.4) / 10, scripts: result.scripts, lcpMs: Math.round(result.lcpMs), cls: Math.round(result.cls * 1000) / 1000 };
}

test("every route is within the JavaScript, layout-shift and paint budgets", async ({ browser }) => {
  // A context that never caches, so every route pays for all the JavaScript it needs.
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, "admin");
  const session = await context.newCDPSession(page);
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });

  // PERF_DETAIL=1 prints every script each route loads, largest first — for finding what to trim.
  if (process.env.PERF_DETAIL) {
    await page.addInitScript(() => void ((window as { __perfDetail?: boolean }).__perfDetail = true));
    page.on("console", (message) => {
      if (message.text().startsWith("PERF-DETAIL")) console.log(message.text());
    });
  }
  const results: Measurement[] = [];
  for (const route of ROUTES) results.push(await measure(page, route));
  console.table(results);

  const over = results.flatMap((r) => [
    ...(r.jsKb > JS_BUDGET_KB ? [`${r.route}: ${r.jsKb} kB of JavaScript (budget ${JS_BUDGET_KB})`] : []),
    ...(r.cls >= CLS_BUDGET ? [`${r.route}: CLS ${r.cls} (budget ${CLS_BUDGET})`] : []),
    ...(r.lcpMs >= LCP_BUDGET_MS ? [`${r.route}: LCP ${r.lcpMs} ms (budget ${LCP_BUDGET_MS})`] : []),
  ]);
  expect(over).toEqual([]);
  await context.close();
});
