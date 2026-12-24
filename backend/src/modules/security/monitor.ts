import { createHash } from "node:crypto";
import { BlockList, isIP } from "node:net";
import type { Request, RequestHandler, Response } from "express";
import { sql } from "drizzle-orm";
import { canonicalDonorCode, canonicalVendorCode } from "@hope/shared";
import { getEnv } from "../../config/env";
import { db } from "../../db/client";
import { securityEvents } from "../../db/tables";
import { logger } from "../../lib/logger";
import { HttpProblem } from "../../lib/problem";
import { cleanSample, describeProbe, probeInBody } from "./probe";

/**
 * Security monitoring of the API (migration 0018). Built so that it costs normal traffic nothing:
 *
 *  - Blocked addresses are checked against an in-memory `BlockList`, refreshed from the database
 *    every 10 seconds (and updated at once by this instance's own automatic blocks).
 *  - Events are classified *after* the response has been sent, buffered, merged (the same event
 *    repeated within a second becomes one row with a count) and written in one batch per second.
 *  - Detection runs once per batch, as a few grouped queries, and only when there were events.
 *  - Payload inspection is a handful of regular expressions over short sign-in fields only.
 */

// ---------- Addresses ---------------------------------------------------

/** `::ffff:203.0.113.7` → `203.0.113.7`; anything that is not an IP → null. */
export function normaliseIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const plain = ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  return isIP(plain) ? plain : null;
}

function addTo(list: BlockList, network: string): void {
  const [address = "", prefix] = network.split("/");
  const family = isIP(address);
  if (!family) return;
  const type = family === 4 ? "ipv4" : "ipv6";
  if (prefix === undefined) list.addAddress(address, type);
  else list.addSubnet(address, Number(prefix), type);
}

const listCheck = (list: BlockList, ip: string) => list.check(ip, isIP(ip) === 4 ? "ipv4" : "ipv6");

let allowlist: BlockList | undefined;
/** SECURITY_ALLOWLIST: never blocked automatically (a manual block still applies). */
export function isAllowlisted(ip: string): boolean {
  if (!allowlist) {
    allowlist = new BlockList();
    for (const entry of getEnv().securityAllowlist) addTo(allowlist, entry);
  }
  return listCheck(allowlist, ip);
}

/**
 * Two lists, because they answer to different rules (security assessment SEC-005):
 *  - `manual`: blocks an operator added by hand. They always apply, also to an allowlisted
 *    address: blocking a compromised office machine must work.
 *  - `automatic`: blocks made by the detection rules. The allowlist is exempt from these.
 * Both are swapped in one assignment, so a check never sees a half-built list.
 */
let blocks = { manual: new BlockList(), automatic: new BlockList() };
let refreshing: Promise<void> | null = null;

export type BlockDecision = "manual" | "automatic" | null;

/** Which kind of block refuses this address, if any. A manual block wins over the allowlist. */
export function blockDecision(ip: string | null): BlockDecision {
  if (ip === null) return null;
  if (listCheck(blocks.manual, ip)) return "manual";
  if (listCheck(blocks.automatic, ip) && !isAllowlisted(ip)) return "automatic";
  return null;
}

export function isBlocked(ip: string | null): boolean {
  return blockDecision(ip) !== null;
}

/** Reloads the active blocks from the database. */
export function refreshBlocks(): Promise<void> {
  refreshing ??= (async () => {
    try {
      const rows = await db.execute<{ network: string; manual: boolean }>(sql`
        SELECT text(network) AS network, created_by IS NOT NULL AS manual FROM app.ip_blocks
        WHERE lifted_at IS NULL AND (expires_at IS NULL OR expires_at > now())`);
      const next = { manual: new BlockList(), automatic: new BlockList() };
      for (const row of rows.rows) addTo(row.manual ? next.manual : next.automatic, row.network);
      blocks = next;
    } catch (err) {
      logger.warn({ err }, "could not refresh blocked addresses; keeping the previous list");
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

// ---------- Events ------------------------------------------------------

export type SecurityEventKind =
  | "login_failed"
  | "account_locked"
  | "mfa_failed"
  | "rate_limited"
  | "probe"
  | "malformed"
  | "origin_rejected"
  | "csrf_rejected"
  | "token_reuse"
  | "blocked_request";

export interface SecurityEventInput {
  kind: SecurityEventKind;
  ip: string | null;
  target?: string | null;
  fingerprint?: string | null;
  method?: string | null;
  path?: string | null;
  userAgent?: string | null;
  detail?: string | null;
}

type Row = Required<SecurityEventInput> & { count: number; occurredAt: string };

const FLUSH_MS = 1_000;
const MAX_BUFFERED = 5_000;
let buffer = new Map<string, Row>();
let dropped = 0;
let timer: NodeJS.Timeout | undefined;
let flushing: Promise<void> = Promise.resolve();

const cut = (value: string | null | undefined, max: number) => (value ? cleanSample(value, max) : null);

/** Request traits that survive a change of IP address (user agent, languages, client hints). */
export function fingerprintOf(req: Request): string {
  const h = req.headers;
  const traits = [h["user-agent"], h["accept-language"], h["sec-ch-ua"], h["sec-ch-ua-platform"]]
    .map((v) => (Array.isArray(v) ? v.join(",") : (v ?? "")))
    .join("|");
  return createHash("sha256").update(traits).digest("hex").slice(0, 16);
}

/** Queues an event; written within a second. Cheap: one Map operation. */
export function recordSecurityEvent(input: SecurityEventInput): void {
  const row: Row = {
    kind: input.kind,
    ip: normaliseIp(input.ip),
    target: cut(input.target?.toLowerCase(), 254),
    fingerprint: input.fingerprint ?? null,
    method: cut(input.method, 10),
    path: cut(input.path, 200),
    userAgent: cut(input.userAgent, 300),
    detail: cut(input.detail, 300),
    count: 1,
    occurredAt: new Date().toISOString(),
  };
  const key = [row.kind, row.ip, row.target, row.fingerprint, row.path, row.detail].join("\u0001");
  const existing = buffer.get(key);
  if (existing) {
    existing.count += 1;
  } else if (buffer.size >= MAX_BUFFERED) {
    dropped += 1; // A flood larger than the buffer: count it, never grow without bound.
  } else {
    buffer.set(key, row);
  }
  timer ??= setTimeout(() => void flushSecurityEvents(), FLUSH_MS);
  timer.unref?.();
}

/** Writes the buffered events and runs detection on them. Safe to call at any time. */
export function flushSecurityEvents(): Promise<void> {
  flushing = flushing.then(async () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (buffer.size === 0) return;
    const rows = [...buffer.values()];
    buffer = new Map();
    if (dropped > 0) {
      logger.warn({ dropped }, "security events dropped: more than the buffer holds in one second");
      dropped = 0;
    }
    try {
      await db.insert(securityEvents).values(rows);
      await detect(rows);
    } catch (err) {
      logger.error({ err }, "could not record security events");
    }
  });
  return flushing;
}

// ---------- Detection ---------------------------------------------------

/** One parameter holding a list (Drizzle would expand a JS array into separate parameters). */
const list = (values: readonly string[]) => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

const WINDOW = "15 minutes";
const MAX_BLOCK_MINUTES = 24 * 60;

interface Finding {
  kind: string;
  severity: "low" | "medium" | "high";
  subjectType: "ip" | "network" | "account" | "fingerprint";
  subject: string;
  count: number;
  details: Record<string, unknown>;
  /** Block the subject (an IP) for this many minutes, doubled for each block in the last 30 days. */
  blockMinutes?: number;
}

async function detect(rows: Row[]): Promise<void> {
  const ips = [...new Set(rows.map((r) => r.ip).filter((ip): ip is string => ip !== null))];
  const targets = [...new Set(rows.filter((r) => r.target && r.kind === "login_failed").map((r) => r.target as string))];
  const fingerprints = [...new Set(rows.filter((r) => r.fingerprint && r.kind === "login_failed").map((r) => r.fingerprint as string))];
  const findings: Finding[] = [];

  if (ips.length > 0) {
    const perIp = await db.execute<{
      ip: string; failures: number; targets: number; limited: number; probes: number; cross_site: number; probe_detail: string | null; network: string;
    }>(sql`
      SELECT host(ip) AS ip,
             COALESCE(sum(count) FILTER (WHERE kind IN ('login_failed', 'mfa_failed')), 0)::int AS failures,
             count(DISTINCT target) FILTER (WHERE kind = 'login_failed')::int AS targets,
             COALESCE(sum(count) FILTER (WHERE kind = 'rate_limited'), 0)::int AS limited,
             COALESCE(sum(count) FILTER (WHERE kind = 'probe'), 0)::int AS probes,
             COALESCE(sum(count) FILTER (WHERE kind IN ('origin_rejected', 'csrf_rejected')), 0)::int AS cross_site,
             max(detail) FILTER (WHERE kind = 'probe') AS probe_detail,
             text(network(set_masklen(ip, CASE WHEN family(ip) = 4 THEN 24 ELSE 64 END))) AS network
      FROM app.security_events
      WHERE occurred_at > now() - ${WINDOW}::interval AND ip = ANY(${list(ips)}::inet[])
      GROUP BY ip`);
    for (const r of perIp.rows) {
      const ip = { subjectType: "ip" as const, subject: r.ip };
      if (r.probes > 0) findings.push({ ...ip, kind: "injection_probe", severity: "high", count: r.probes, details: { lastProbe: r.probe_detail }, blockMinutes: 60 });
      if (r.targets >= 5) findings.push({ ...ip, kind: "password_spraying", severity: "high", count: r.failures, details: { accounts: r.targets }, blockMinutes: 60 });
      if (r.failures >= 20) findings.push({ ...ip, kind: "brute_force", severity: "high", count: r.failures, details: { failures: r.failures }, blockMinutes: 15 });
      if (r.limited >= 100) findings.push({ ...ip, kind: "rate_limit_abuse", severity: "medium", count: r.limited, details: { refused: r.limited }, blockMinutes: 15 });
      if (r.cross_site >= 10) findings.push({ ...ip, kind: "cross_site", severity: "medium", count: r.cross_site, details: { refused: r.cross_site } });
    }

    // Many addresses of one network failing: rotating through a provider's range. Not blocked
    // automatically (a shared office or mobile network would lock out real staff).
    const networks = [...new Set(perIp.rows.map((r) => r.network))];
    const perNetwork = await db.execute<{ network: string; ips: number; failures: number }>(sql`
      SELECT text(network(set_masklen(ip, CASE WHEN family(ip) = 4 THEN 24 ELSE 64 END))) AS network,
             count(DISTINCT ip)::int AS ips, COALESCE(sum(count), 0)::int AS failures
      FROM app.security_events
      WHERE occurred_at > now() - ${WINDOW}::interval AND kind IN ('login_failed', 'mfa_failed', 'probe')
        AND network(set_masklen(ip, CASE WHEN family(ip) = 4 THEN 24 ELSE 64 END)) = ANY(${list(networks)}::cidr[])
      GROUP BY 1 HAVING count(DISTINCT ip) >= 10`);
    for (const r of perNetwork.rows) {
      findings.push({ kind: "network_attack", severity: "medium", subjectType: "network", subject: r.network, count: r.failures, details: { addresses: r.ips } });
    }
  }

  if (targets.length > 0) {
    const perTarget = await db.execute<{ target: string; ips: number; failures: number }>(sql`
      SELECT target, count(DISTINCT ip)::int AS ips, COALESCE(sum(count), 0)::int AS failures
      FROM app.security_events
      WHERE occurred_at > now() - ${WINDOW}::interval AND kind = 'login_failed' AND target = ANY(${list(targets)})
      GROUP BY target HAVING count(DISTINCT ip) >= 5`);
    for (const r of perTarget.rows) {
      findings.push({ kind: "distributed_attack", severity: "high", subjectType: "account", subject: r.target, count: r.failures, details: { addresses: r.ips } });
    }
  }

  if (fingerprints.length > 0) {
    const perFingerprint = await db.execute<{ fingerprint: string; ips: number; failures: number }>(sql`
      SELECT fingerprint, count(DISTINCT ip)::int AS ips, COALESCE(sum(count), 0)::int AS failures
      FROM app.security_events
      WHERE occurred_at > now() - ${WINDOW}::interval AND kind = 'login_failed' AND fingerprint = ANY(${list(fingerprints)})
      GROUP BY fingerprint HAVING count(DISTINCT ip) >= 10`);
    for (const r of perFingerprint.rows) {
      findings.push({ kind: "shared_fingerprint", severity: "medium", subjectType: "fingerprint", subject: r.fingerprint, count: r.failures, details: { addresses: r.ips } });
    }
  }

  for (const r of rows.filter((row) => row.kind === "token_reuse" && row.target)) {
    findings.push({ kind: "token_theft", severity: "high", subjectType: "account", subject: r.target as string, count: r.count, details: { ip: r.ip } });
  }

  for (const finding of findings) await raise(finding);
}

/**
 * Opens (or updates) the anomaly, and blocks its IP when the rule says so. A newly opened
 * anomaly also notifies the super admins (bell), in the same statement; updates of an anomaly
 * that is already open do not, so an ongoing attack does not flood the bell.
 */
async function raise(finding: Finding): Promise<void> {
  const anomaly = await db.execute<{ id: string }>(sql`
    WITH opened AS (
      INSERT INTO app.security_anomalies (kind, severity, subject_type, subject, event_count, details)
      VALUES (${finding.kind}, ${finding.severity}, ${finding.subjectType}, ${finding.subject}, ${finding.count}, ${JSON.stringify(finding.details)}::jsonb)
      ON CONFLICT (kind, subject) WHERE status = 'open' DO UPDATE
        SET last_seen = now(),
            event_count = GREATEST(app.security_anomalies.event_count, EXCLUDED.event_count),
            details = EXCLUDED.details
      RETURNING id, kind, severity, subject, (xmax = 0) AS inserted
    ), notified AS (
      INSERT INTO app.notifications (kind, actor_id, entity_type, entity_id, summary)
      SELECT 'anomaly_detected', NULL, 'anomaly', o.id,
             jsonb_build_object('anomalyKind', o.kind, 'severity', o.severity, 'subject', left(o.subject, 200))
      FROM opened o WHERE o.inserted
    )
    SELECT id FROM opened`);
  const id = anomaly.rows[0]?.id;
  if (!id || finding.blockMinutes === undefined || finding.subjectType !== "ip" || isAllowlisted(finding.subject)) return;

  const created = await db.execute<{ network: string }>(sql`
    INSERT INTO app.ip_blocks (network, reason, anomaly_id, expires_at)
    SELECT ${finding.subject}::cidr, ${`Automatic: ${finding.kind}`}, ${id},
           now() + make_interval(mins => LEAST(${MAX_BLOCK_MINUTES}, ${finding.blockMinutes} * power(2, LEAST(prior.n, 10))::int))
    FROM (SELECT count(*)::int AS n FROM app.ip_blocks
          WHERE network = ${finding.subject}::cidr AND created_at > now() - interval '30 days') AS prior
    WHERE NOT EXISTS (
      SELECT 1 FROM app.ip_blocks b
      WHERE b.lifted_at IS NULL AND (b.expires_at IS NULL OR b.expires_at > now()) AND b.network >>= ${finding.subject}::inet)
    RETURNING text(network) AS network`);
  if (created.rows[0]) {
    addTo(blocks.automatic, created.rows[0].network);
    logger.warn({ ip: finding.subject, rule: finding.kind }, "address blocked automatically");
  }
}

// ---------- Request handling ----------------------------------------------

const blockedProblem = () =>
  new HttpProblem({
    status: 403,
    slug: "blocked",
    title: "Access blocked",
    detail: "Requests from your network have been blocked. If you are a member of staff, contact your administrator.",
  });

function describe(req: Request, res: Response): Omit<SecurityEventInput, "kind"> {
  return {
    ip: req.ip ?? null,
    fingerprint: fingerprintOf(req),
    method: req.method,
    path: req.originalUrl.split("?")[0] ?? null,
    userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
    detail: typeof res.locals.securityDetail === "string" ? res.locals.securityDetail : null,
  };
}

/** Staff, donor and vendor sign-in endpoints alike. */
const AUTH_PATH = /^\/v1\/(?:(?:donor|vendor)-portal\/)?auth\//;
const LOGIN_PATHS = new Set(["/v1/auth/login", "/v1/donor-portal/auth/login", "/v1/vendor-portal/auth/login"]);

/**
 * The account a sign-in was for: an email address, a Donor ID or a Vendor ID. IDs follow one another, so trying one
 * password on many of them must count as many accounts. IDs in one spelling; anything else typed is not kept.
 */
function accountIn(body: Record<string, unknown> | undefined): string | null {
  const text = (name: string) => (typeof body?.[name] === "string" ? body[name].trim() : "");
  const identifier = text("identifier");
  return text("email") || (identifier.includes("@") ? identifier : canonicalDonorCode(identifier)) || canonicalVendorCode(text("vendorCode"));
}

/**
 * First middleware after the health check: refuses blocked addresses, and classifies the
 * outcome of every request once its response has been sent (no added latency).
 */
export const securityGuard: RequestHandler = (req, res, next) => {
  const ip = normaliseIp(req.ip);
  // A manual block refuses an allowlisted address too; an automatic one does not (blockDecision).
  if (isBlocked(ip)) {
    recordSecurityEvent({ kind: "blocked_request", ...describe(req, res), detail: null });
    return next(blockedProblem());
  }
  res.on("finish", () => {
    const status = res.statusCode;
    if (status < 400) return;
    const path = req.originalUrl.split("?")[0] ?? "";
    const marked = res.locals.securityKind as SecurityEventKind | undefined;
    const body = req.body as Record<string, unknown> | undefined;
    const account = accountIn(body);
    let kind: SecurityEventKind | undefined = marked;
    if (!kind && status === 429) kind = "rate_limited";
    else if (!kind && status === 401 && LOGIN_PATHS.has(path)) kind = "login_failed";
    else if (!kind && status === 401 && path === "/v1/auth/mfa") kind = "mfa_failed";
    else if (!kind && status === 422 && AUTH_PATH.test(path)) kind = "malformed";
    // An attack payload typed into the email field is not an account: it is not kept either.
    const target = ["email", "identifier"].includes(String(res.locals.securityProbeField)) ? null : account;
    if (kind) recordSecurityEvent({ kind, ...describe(req, res), target });
  });
  next();
};

/**
 * On the public sign-in endpoints (after the body is parsed): an attack payload in the email,
 * code, ticket or token field blocks the sender at once on this instance (and, within seconds,
 * everywhere through the database).
 */
export const inspectAuthPayload: RequestHandler = (req, res, next) => {
  if (req.method !== "POST") return next();
  const probe = probeInBody(req.body);
  if (!probe) return next();
  const ip = normaliseIp(req.ip);
  res.locals.securityKind = "probe";
  // The rule, the field and a length range: never what was typed (probe.ts, SEC-006).
  res.locals.securityDetail = describeProbe(probe);
  res.locals.securityProbeField = probe.field;
  if (ip && !isAllowlisted(ip)) {
    addTo(blocks.automatic, ip);
    void flushSecurityEvents();
  }
  next(blockedProblem());
};

// ---------- Lifecycle -------------------------------------------------------

let refreshTimer: NodeJS.Timeout | undefined;

/** API start-up: load blocks now and every 10 seconds. */
export async function startSecurityMonitor(): Promise<void> {
  await refreshBlocks();
  refreshTimer = setInterval(() => void refreshBlocks(), 10_000);
  refreshTimer.unref();
}

/** Shutdown: write whatever is still buffered. */
export async function stopSecurityMonitor(): Promise<void> {
  if (refreshTimer) clearInterval(refreshTimer);
  await flushSecurityEvents();
}

/** Maintenance: events older than 90 days go (in chunks, so the table is never locked for long). */
export async function purgeSecurityEvents(): Promise<{ purged: number }> {
  let purged = 0;
  for (;;) {
    const result = await db.execute(sql`
      DELETE FROM app.security_events WHERE id IN (
        SELECT id FROM app.security_events WHERE occurred_at < now() - interval '90 days' LIMIT 10000)`);
    purged += result.rowCount ?? 0;
    if ((result.rowCount ?? 0) < 10000) return { purged };
  }
}
