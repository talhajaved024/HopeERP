import { randomUUID } from "node:crypto";
import type { Request } from "express";
import { pinoHttp } from "pino-http";
import { logger } from "../lib/logger";
import { serializeError } from "../lib/safe-error";

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Step 1 of the middleware chain: request id (accepted from the portal's BFF when well-formed,
 * otherwise generated), echoed in `x-request-id`, and a pino child logger at `req.log`.
 */
export const requestContext = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const incoming = req.headers["x-request-id"];
    const id = typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader("x-request-id", id);
    return id;
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return "error";
    if (res.statusCode >= 400) return "warn";
    return "info";
  },
  serializers: {
    // Path only: query strings can carry search terms (donor names, emails).
    req: (req: { id: unknown; method: string; url: string }) => ({
      id: req.id,
      method: req.method,
      path: req.url.split("?")[0],
    }),
    res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    // pino-http would otherwise install the standard serializer, which logs a failed query's
    // bound values (security assessment SEC-004).
    err: serializeError,
  },
});

export function requestId(req: Request): string | undefined {
  return typeof req.id === "string" ? req.id : undefined;
}

export function clientIp(req: Request): string | null {
  return req.ip ?? null;
}

export function userAgent(req: Request): string | null {
  const ua = req.headers["user-agent"];
  return typeof ua === "string" ? ua.slice(0, 400) : null;
}
