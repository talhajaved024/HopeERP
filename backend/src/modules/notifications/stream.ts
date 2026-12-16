import type { Request, Response } from "express";
import { decodeJwt } from "jose";
import pg from "pg";
import { COOKIE_ACCESS, NOTIFICATION_STREAM_EVENT } from "@hope/shared";
import { getEnv } from "../../config/env";
import { logger } from "../../lib/logger";
import { HttpProblem } from "../../lib/problem";
import { LIVE_CACHE_MS, liveSessionRole } from "../auth/live-session";
import { getCatalog } from "../lookups/catalog";

/**
 * Live notifications: Server-Sent Events, one stream per open portal tab.
 *  - One dedicated Postgres connection per API process LISTENs on `hope_notifications`; the
 *    notifications table's trigger NOTIFYs on commit, from the API or the worker alike.
 *  - Each event is passed only to streams whose role receives that kind, and never to the
 *    person who caused it. It carries the notification id only: the browser then reads the
 *    list through the normal, permission-checked endpoint.
 *  - A stream ends when the access token it was opened with expires (at most STREAM_MAX_MS),
 *    so a revoked session or a changed role stops receiving events; the browser reconnects
 *    with fresh cookies.
 */
export const CHANNEL = "hope_notifications";
const HEARTBEAT_MS = 25_000;
const STREAM_MAX_MS = 10 * 60_000;
const RETRY_MS = 5_000;
const MAX_STREAMS_PER_USER = 5;
const MAX_STREAMS = 2_000;
const RECONNECT_MAX_MS = 30_000;

interface Subscriber {
  userId: string;
  role: string;
  res: Response;
}

const subscribers = new Set<Subscriber>();
let heartbeat: NodeJS.Timeout | undefined;
let listener: pg.Client | undefined;
let reconnectTimer: NodeJS.Timeout | undefined;
let reconnectDelay = 1_000;
let running = false;

function write(sub: Subscriber, chunk: string): void {
  if (!sub.res.writableEnded) sub.res.write(chunk);
}

interface Payload {
  id: string;
  kind: string;
  actor: string | null;
}

function parse(raw: string | undefined): Payload | undefined {
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw) as Partial<Payload>;
    if (typeof value.id !== "string" || !/^\d{1,18}$/.test(value.id) || typeof value.kind !== "string") return undefined;
    return { id: value.id, kind: value.kind, actor: typeof value.actor === "string" ? value.actor : null };
  } catch {
    return undefined;
  }
}

/** Passes one committed notification to every stream allowed to see it. */
export async function dispatch(raw: string | undefined): Promise<void> {
  const payload = parse(raw);
  if (!payload || subscribers.size === 0) return;
  const catalog = await getCatalog();
  const message = `event: ${NOTIFICATION_STREAM_EVENT}\nid: ${payload.id}\ndata: ${JSON.stringify({ id: payload.id })}\n\n`;
  for (const sub of subscribers) {
    if (sub.userId === payload.actor) continue;
    if (!catalog.roles.get(sub.role)?.notificationKinds.has(payload.kind)) continue;
    write(sub, message);
  }
}

async function connect(): Promise<void> {
  const env = getEnv();
  const client = new pg.Client({ connectionString: env.databaseListenUrl ?? env.databaseUrl, keepAlive: true });
  client.on("notification", (message) => {
    if (message.channel === CHANNEL) void dispatch(message.payload).catch((err: unknown) => logger.warn({ err }, "notification dispatch failed"));
  });
  const lost = (err?: unknown) => {
    if (listener !== client) return;
    listener = undefined;
    client.removeAllListeners();
    void client.end().catch(() => undefined);
    if (running) {
      logger.warn({ err }, "notification listener lost; reconnecting");
      scheduleReconnect();
    }
  };
  client.on("error", lost);
  client.on("end", () => lost());
  listener = client;
  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    reconnectDelay = 1_000;
  } catch (err) {
    lost(err);
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer || !running) return;
  // Streams stay open meanwhile; browsers also re-read the list when they reconnect.
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    void connect();
  }, reconnectDelay);
  reconnectTimer.unref();
  reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
}

export async function startNotificationStream(): Promise<void> {
  if (running) return;
  running = true;
  heartbeat = setInterval(() => {
    for (const sub of subscribers) write(sub, ": ping\n\n");
  }, HEARTBEAT_MS);
  heartbeat.unref();
  await connect();
}

export async function stopNotificationStream(): Promise<void> {
  running = false;
  clearInterval(heartbeat);
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  for (const sub of subscribers) sub.res.end();
  subscribers.clear();
  const client = listener;
  listener = undefined;
  if (client) {
    client.removeAllListeners();
    await client.end().catch(() => undefined);
  }
}

/** How long the access token this stream was opened with is still valid (already verified). */
function tokenLifetimeMs(req: Request): number {
  const raw = (req.cookies as Record<string, unknown> | undefined)?.[COOKIE_ACCESS];
  try {
    const exp = typeof raw === "string" ? decodeJwt(raw).exp : undefined;
    return exp ? Math.max(0, exp * 1000 - Date.now()) : 0;
  } catch {
    return 0;
  }
}

const tooMany = () =>
  new HttpProblem({ status: 429, slug: "too-many-streams", title: "Too many open tabs", detail: "Close some portal tabs to receive live notifications." });

/** GET /v1/notifications/stream (req.user is set and authorised by the route). */
export function openStream(req: Request, res: Response): void {
  const user = req.user;
  if (!user) throw new Error("openStream needs an authenticated request");
  let mine = 0;
  for (const sub of subscribers) if (sub.userId === user.id) mine += 1;
  if (mine >= MAX_STREAMS_PER_USER || subscribers.size >= MAX_STREAMS) throw tooMany();

  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-store, no-transform",
    Connection: "keep-alive",
    // Reverse proxies (Nginx) must pass events through as they come.
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  req.socket.setKeepAlive(true);
  req.socket.setTimeout(0);

  const sub: Subscriber = { userId: user.id, role: user.role, res };
  subscribers.add(sub);
  res.write(`retry: ${RETRY_MS}\nevent: ready\ndata: {}\n\n`);

  const lifetime = Math.min(tokenLifetimeMs(req), STREAM_MAX_MS);
  const expire = setTimeout(() => res.end(), lifetime);
  expire.unref();
  // The sign-in can end while the stream is open (signed out everywhere, deactivated, role
  // changed): re-check it as every request does and end the stream once it is not live (audit M1).
  const liveCheck = setInterval(() => {
    liveSessionRole(user.sid, user.id).then(
      (role) => {
        if (role !== user.role && !res.writableEnded) res.end();
      },
      () => undefined,
    );
  }, LIVE_CACHE_MS * 2);
  liveCheck.unref();
  const close = () => {
    clearTimeout(expire);
    clearInterval(liveCheck);
    subscribers.delete(sub);
  };
  res.on("close", close);
  req.on("close", () => {
    close();
    if (!res.writableEnded) res.end();
  });
}

/** Number of open streams (health checks and tests). */
export function openStreams(): number {
  return subscribers.size;
}
