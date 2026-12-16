// k6 load test for the API (build plan M7.3). Run with `npm run load:api` from the repository
// root (scripts/load-test.ps1): it starts a disposable API with LOAD_USERS accounts and seed
// data, holds the administrators' live notification streams open (load/streams.mjs) and runs
// this script in Docker.
//
// One virtual user = one staff member with an account of their own (the API limits each account
// to 300 requests a minute, and that limit stays on). Each iteration is one page view as the
// portal makes it — the session and lookup lists (every page load), then the screen's data —
// followed by 5–15 s of reading, like a person. Roles: 1 in 50 an administrator (also reads the
// bell), about 1 in 5 finance (also writes), the rest read.
//
// Targets (docs/02-backend.md §1): p95 read < 120 ms, p95 write < 250 ms, < 1 % failures.
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";

const BASE = __ENV.BASE || "http://host.docker.internal:8190";
const ORIGIN = __ENV.ORIGIN || "http://localhost:3190";
const THINK_MIN = Number(__ENV.THINK_MIN || 5);
const THINK_MAX = Number(__ENV.THINK_MAX || 15);
const HOLD = __ENV.HOLD || "3m";
const sessions = new SharedArray("sessions", () => JSON.parse(open("/load/.sessions.json")));

export const options = {
  scenarios: {
    staff: {
      executor: "ramping-vus",
      startVUs: 0,
      // Everyone arrives within two minutes (a morning rush), then stays.
      stages: [{ duration: "2m", target: sessions.length }, { duration: HOLD, target: sessions.length }],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    "http_req_duration{kind:read}": ["p(95)<120"],
    "http_req_duration{kind:write}": ["p(95)<250"],
    "http_req_duration{kind:page}": ["p(95)<120"],
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
  },
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
};

function headers(session, write) {
  return {
    Cookie: `__Host-hope_at=${session.accessToken}; __Host-hope_csrf=${session.csrf}`,
    Origin: ORIGIN,
    ...(write ? { "x-csrf-token": session.csrf, "Content-Type": "application/json" } : {}),
  };
}

const SCREENS = [
  "/v1/donors?limit=50",
  "/v1/donations?limit=50",
  "/v1/donations?status=pending&limit=50",
  "/v1/projects?limit=50",
  "/v1/dashboard/summary",
  "/v1/donors?search=Load%20Donor%2042",
  "/v1/payments?limit=50",
];
// The receipts list needs receipts:issue (finance).
const FINANCE_SCREENS = [...SCREENS, "/v1/receipts?limit=50"];

function get(session, path, kind) {
  const res = http.get(`${BASE}${path}`, { headers: headers(session, false), tags: { kind, name: path.split("?")[0] } });
  check(res, { [`${kind} 200`]: (r) => r.status === 200 });
  logFailure(res, `GET ${path.split("?")[0]}`, session);
  return res;
}

/** One line per failed request (grep the output for "FAILED"), so a failure names its cause. */
function logFailure(res, name, session) {
  if (res.status >= 200 && res.status < 300) return;
  const body = String(res.body || res.error || "").replace(/\s+/g, " ").slice(0, 160);
  console.warn(`FAILED ${res.status} ${name} role=${session.role} at=${new Date().toISOString().slice(11, 19)}${body}`);
}

export default function () {
  const session = sessions[(__VU - 1) % sessions.length];
  // What every page load asks for (portal layout).
  get(session, "/v1/auth/me", "page");
  get(session, "/v1/lookups", "page");
  if (session.role === "admin") get(session, "/v1/notifications?limit=20", "read");

  if (session.role === "finance" && Math.random() < 0.3) write(session);
  else {
    const screens = session.role === "finance" ? FINANCE_SCREENS : SCREENS;
    get(session, screens[Math.floor(Math.random() * screens.length)], "read");
  }

  sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));
}

function uuid() {
  return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

function write(session) {
  const h = headers(session, true);
  const donor = http.post(`${BASE}/v1/donors`, JSON.stringify({ fullName: `K6 Donor ${__VU}-${__ITER}` }), { headers: h, tags: { kind: "write", name: "POST /v1/donors" } });
  check(donor, { "donor 201": (r) => r.status === 201 });
  logFailure(donor, "POST /v1/donors", session);
  if (donor.status === 201) {
    const today = new Date().toISOString().slice(0, 10);
    const donation = http.post(
      `${BASE}/v1/donations`,
      JSON.stringify({ donorId: donor.json("id"), donationDate: today, amount: "5000", payment: { method: "cash", amount: "2000", paymentDate: today } }),
      { headers: { ...h, "Idempotency-Key": uuid() }, tags: { kind: "write", name: "POST /v1/donations" } },
    );
    check(donation, { "donation 201": (r) => r.status === 201 });
    logFailure(donation, "POST /v1/donations", session);
  }
}
