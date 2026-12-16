import { Router, type RequestHandler } from "express";
import { and, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  anomalyListQuerySchema,
  idParamsSchema,
  ipBlockCreateSchema,
  type AnomalyListQuery,
  type IpBlock,
  type IpBlockCreate,
  type Paginated,
  type SecurityAnomaly,
  type SecurityEvent,
} from "@hope/shared";
import { db } from "../../db/client";
import { ipBlocks, securityAnomalies, securityEvents, users } from "../../db/tables";
import { audit, withAuditTx } from "../../db/tx";
import { toIso, toIsoOrNull } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { notFound, validationFailed } from "../../lib/problem";
import { actorOf } from "../../middleware/actor";
import { authorize } from "../../middleware/authorize";
import { input, validate } from "../../middleware/validate";
import { isIP } from "node:net";
import { getEnv } from "../../config/env";
import { normaliseIp, refreshBlocks } from "./monitor";

/**
 * /v1/security — the Anomalies screen. `security:manage` is held by super admins only
 * (migration 0018), so nobody else can see or call any of this.
 */
const CURSOR_SCOPE = "anomalies";
const EVENTS_SHOWN = 200;

/** Rows of an anomaly's subject: the IP, the network, the account or the client fingerprint. */
function subjectFilter(anomaly: typeof securityAnomalies.$inferSelect): SQL {
  switch (anomaly.subjectType) {
    case "ip":
      return sql`${securityEvents.ip} = ${anomaly.subject}::inet`;
    case "network":
      return sql`${securityEvents.ip} <<= ${anomaly.subject}::cidr`;
    case "account":
      return eq(securityEvents.target, anomaly.subject);
    default:
      return eq(securityEvents.fingerprint, anomaly.subject);
  }
}

const activeBlock = sql`${ipBlocks.liftedAt} IS NULL AND (${ipBlocks.expiresAt} IS NULL OR ${ipBlocks.expiresAt} > now())`;

const listAnomalies: RequestHandler = async (req, res) => {
  const { query } = input<unknown, AnomalyListQuery>(req);
  const cursor = decodeCursor(CURSOR_SCOPE, query.cursor);
  const where: SQL[] = [];
  if (query.status) where.push(eq(securityAnomalies.status, query.status));
  if (query.kind) where.push(eq(securityAnomalies.kind, query.kind));
  if (cursor) {
    where.push(sql`(${securityAnomalies.lastSeen}, ${securityAnomalies.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`);
  }
  // The block (if any) that covers an IP or network subject, in the same query.
  const block = sql<string | null>`(
    SELECT CASE WHEN bool_or(b.expires_at IS NULL) THEN 'forever' ELSE max(b.expires_at)::text END
    FROM app.ip_blocks b
    WHERE b.lifted_at IS NULL AND (b.expires_at IS NULL OR b.expires_at > now())
      AND ${securityAnomalies.subjectType} IN ('ip', 'network')
      AND b.network >>= ${securityAnomalies.subject}::cidr)`;
  const rows = await db
    .select({ anomaly: securityAnomalies, block })
    .from(securityAnomalies)
    .where(and(...where))
    .orderBy(desc(securityAnomalies.lastSeen), desc(securityAnomalies.id))
    .limit(query.limit + 1);
  const page: Paginated<SecurityAnomaly> = toPage(
    rows,
    query.limit,
    CURSOR_SCOPE,
    (r) => [r.anomaly.lastSeen, r.anomaly.id],
    ({ anomaly: a, block: b }) => ({
      id: a.id,
      kind: a.kind,
      severity: a.severity as SecurityAnomaly["severity"],
      subjectType: a.subjectType as SecurityAnomaly["subjectType"],
      subject: a.subject,
      firstSeen: toIso(a.firstSeen),
      lastSeen: toIso(a.lastSeen),
      eventCount: a.eventCount,
      status: a.status as SecurityAnomaly["status"],
      resolvedAt: toIsoOrNull(a.resolvedAt),
      blocked: b !== null,
      blockedUntil: b === null || b === "forever" ? null : new Date(b).toISOString(),
      details: (a.details ?? {}) as Record<string, unknown>,
    }),
  );
  res.set("Cache-Control", "private, no-store").json(page);
};

const anomalyEvents: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, { id: string }>(req);
  const [anomaly] = await db.select().from(securityAnomalies).where(eq(securityAnomalies.id, params.id)).limit(1);
  if (!anomaly) throw notFound("Anomaly");
  const rows = await db
    .select({
      id: securityEvents.id,
      occurredAt: securityEvents.occurredAt,
      kind: securityEvents.kind,
      ip: sql<string | null>`host(${securityEvents.ip})`,
      target: securityEvents.target,
      fingerprint: securityEvents.fingerprint,
      method: securityEvents.method,
      path: securityEvents.path,
      userAgent: securityEvents.userAgent,
      detail: securityEvents.detail,
      count: securityEvents.count,
    })
    .from(securityEvents)
    .where(and(subjectFilter(anomaly), sql`${securityEvents.occurredAt} >= ${anomaly.firstSeen}::timestamptz - interval '15 minutes'`))
    .orderBy(desc(securityEvents.occurredAt), desc(securityEvents.id))
    .limit(EVENTS_SHOWN);
  const data: SecurityEvent[] = rows.map((r) => ({ ...r, occurredAt: toIso(r.occurredAt) }));
  res.set("Cache-Control", "private, no-store").json({ data });
};

const resolveAnomaly: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, { id: string }>(req);
  const actor = actorOf(req);
  await withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .update(securityAnomalies)
      .set({ status: "resolved", resolvedAt: sql`now()`, resolvedBy: actor.id })
      .where(and(eq(securityAnomalies.id, params.id), eq(securityAnomalies.status, "open")))
      .returning({ id: securityAnomalies.id, kind: securityAnomalies.kind, subject: securityAnomalies.subject });
    if (!row) throw notFound("Open anomaly");
    await audit(tx, { action: "SECURITY_ANOMALY_RESOLVED", actorId: actor.id, ip: actor.ip, tableName: "security_anomalies", recordId: row.id, data: { kind: row.kind, subject: row.subject } });
  });
  res.status(204).end();
};

const creator = alias(users, "creator");

/** SECURITY_ALLOWLIST as one array parameter; entries that are not addresses are ignored, as in the guard. */
function allowlistParam(): SQL {
  const entries = getEnv().securityAllowlist.filter((entry) => isIP(entry.split("/")[0] ?? "") !== 0);
  return sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(entries)}::jsonb))::inet[]`;
}

const listBlocks: RequestHandler = async (_req, res) => {
  const rows = await db
    .select({
      id: ipBlocks.id,
      network: sql<string>`text(${ipBlocks.network})`,
      // Whether the block and the allowlist share addresses: what the guard then does with them
      // depends on who made the block (monitor.ts `blockDecision`).
      onAllowlist: sql<boolean>`EXISTS (SELECT 1 FROM unnest(${allowlistParam()}) AS a(entry) WHERE a.entry && ${ipBlocks.network})`,
      reason: ipBlocks.reason,
      createdBy: ipBlocks.createdBy,
      createdByName: creator.fullName,
      createdAt: ipBlocks.createdAt,
      expiresAt: ipBlocks.expiresAt,
      anomalyId: ipBlocks.anomalyId,
    })
    .from(ipBlocks)
    .leftJoin(creator, eq(creator.id, ipBlocks.createdBy))
    .where(activeBlock)
    .orderBy(desc(ipBlocks.createdAt))
    .limit(500);
  const data: IpBlock[] = rows.map(({ createdBy, ...r }) => ({
    ...r,
    automatic: createdBy === null,
    createdAt: toIso(r.createdAt),
    expiresAt: toIsoOrNull(r.expiresAt),
  }));
  res.set("Cache-Control", "private, no-store").json({ data });
};

const addBlock: RequestHandler = async (req, res) => {
  const { body } = input<IpBlockCreate>(req);
  const actor = actorOf(req);
  // PostgreSQL normalises the address (and refuses an invalid one) — outside the transaction,
  // which an error would otherwise abort.
  let network: string;
  try {
    const parsed = await db.execute<{ network: string }>(sql`SELECT text(${body.network}::cidr) AS network`);
    network = parsed.rows[0]?.network ?? "";
  } catch {
    throw validationFailed([{ path: "network", message: "Enter an IP address or a network such as 203.0.113.0/24" }]);
  }
  // A block made by hand applies to every address in it, allowlisted or not (security assessment
  // SEC-005). So it must not take in the address it is being made from: nobody could lift it.
  const own = normaliseIp(actor.ip);
  if (own) {
    const covered = await db.execute<{ covered: boolean }>(sql`SELECT ${own}::inet <<= ${network}::cidr AS covered`);
    if (covered.rows[0]?.covered) {
      throw validationFailed([{ path: "network", message: "This includes the address you are connected from. Blocking it would lock you out." }]);
    }
  }
  const id = await withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .insert(ipBlocks)
      .values({
        network,
        reason: body.reason,
        createdBy: actor.id,
        expiresAt: body.minutes ? sql`now() + make_interval(mins => ${body.minutes})` : null,
      })
      .returning({ id: ipBlocks.id });
    if (!row) throw new Error("Block insert returned no row");
    await audit(tx, { action: "SECURITY_BLOCK_ADDED", actorId: actor.id, ip: actor.ip, tableName: "ip_blocks", recordId: row.id, data: { network, minutes: body.minutes ?? null, reason: body.reason } });
    return row.id;
  });
  await refreshBlocks();
  res.status(201).json({ id });
};

const liftBlock: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, { id: string }>(req);
  const actor = actorOf(req);
  await withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .update(ipBlocks)
      .set({ liftedAt: sql`now()`, liftedBy: actor.id })
      .where(and(eq(ipBlocks.id, params.id), isNull(ipBlocks.liftedAt), or(isNull(ipBlocks.expiresAt), sql`${ipBlocks.expiresAt} > now()`)))
      .returning({ id: ipBlocks.id, network: sql<string>`text(${ipBlocks.network})` });
    if (!row) throw notFound("Active block");
    await audit(tx, { action: "SECURITY_BLOCK_LIFTED", actorId: actor.id, ip: actor.ip, tableName: "ip_blocks", recordId: row.id, data: { network: row.network } });
  });
  await refreshBlocks();
  res.status(204).end();
};

/** Mounted at /v1/security. */
export const securityRouter = Router();
const manage = () => authorize("security:manage");

securityRouter.get("/anomalies", manage(), validate({ query: anomalyListQuerySchema }), listAnomalies);
securityRouter.get("/anomalies/:id/events", manage(), validate({ params: idParamsSchema }), anomalyEvents);
securityRouter.post("/anomalies/:id/resolve", manage(), validate({ params: idParamsSchema }), resolveAnomaly);
securityRouter.get("/blocks", manage(), validate({}), listBlocks);
securityRouter.post("/blocks", manage(), validate({ body: ipBlockCreateSchema }), addBlock);
securityRouter.post("/blocks/:id/lift", manage(), validate({ params: idParamsSchema }), liftBlock);
