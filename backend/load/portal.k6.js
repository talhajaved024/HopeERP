// k6 load test for the portal (Next.js production build): full page loads as staff make them,
// each one server-rendered (session, lookup lists and the screen's first page fetched from the
// API). Run against `next start` with API_INTERNAL_URL pointing at the load-test API.
//
// Targets: p95 page load (server response) < 500 ms, < 1 % failures.
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";

const PORTAL = __ENV.PORTAL || "http://host.docker.internal:3190";
const HOLD = __ENV.HOLD || "3m";
const THINK_MIN = Number(__ENV.THINK_MIN || 5);
const THINK_MAX = Number(__ENV.THINK_MAX || 15);
const sessions = new SharedArray("sessions", () => JSON.parse(open("/load/.sessions.json")));

export const options = {
  scenarios: {
    staff: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [{ duration: "2m", target: sessions.length }, { duration: HOLD, target: sessions.length }],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    "http_req_duration{kind:page}": ["p(95)<500"],
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
  },
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
};

const PAGES = ["/dashboard", "/donors", "/donations", "/projects", "/payments", "/receipts"];

export default function () {
  const session = sessions[(__VU - 1) % sessions.length];
  const page = PAGES[Math.floor(Math.random() * PAGES.length)];
  // A refresh cookie must be present for the portal to treat the visit as signed in; the access
  // cookie is valid, so it is never used.
  const res = http.get(`${PORTAL}${page}`, {
    headers: { Cookie: `__Host-hope_at=${session.accessToken}; __Host-hope_rt=load-test; __Host-hope_csrf=${session.csrf}` },
    redirects: 0,
    tags: { kind: "page", name: page },
  });
  const ok = check(res, { "page 200": (r) => r.status === 200 && r.body.includes("Skip to content") });
  if (!ok) {
    const body = String(res.body || res.error || "").replace(/\s+/g, " ").slice(0, 160);
    console.warn(`FAILED ${res.status} GET ${page} location=${res.headers.Location || "-"} ${body}`);
  }
  sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));
}
