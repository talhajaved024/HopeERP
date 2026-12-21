import type { Request, RequestHandler } from "express";
import { IDEMPOTENCY_HEADER } from "@hope/shared";
import { z, type ZodType } from "zod";
import { validationFailed } from "../lib/problem";

/**
 * One key per opened form. Optional: portals released before 21 Dec 2026 send none with a new
 * project or vendor.
 */
export const optionalIdempotencyHeader = z.object({
  [IDEMPOTENCY_HEADER]: z.uuid("Idempotency-Key header must be a UUID").optional(),
});

/** Marker read by the router test: every /v1 route must declare `validate({...})`. */
export const VALIDATED = Symbol("hope.validated");

export type ValidatedHandler = RequestHandler & { [VALIDATED]?: true };

export interface ValidationSchemas {
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
  /** Validated but left in place on `req.headers`; read the parsed copy with `input()`. */
  headers?: ZodType;
}

interface ParsedInput {
  params: unknown;
  query: unknown;
  body: unknown;
  headers: unknown;
}

const INPUT = Symbol("hope.input");
type WithInput = Request & { [INPUT]?: ParsedInput };

/**
 * PostgreSQL text cannot hold a NUL character: a value containing one would fail inside the query
 * and surface as a 500. No real field needs it, so it is refused here, for every route, as invalid
 * input (found by the security sweep of 29 Nov 2026: `?search=%00`).
 */
function refuseNul(value: unknown, path: string, depth = 0): void {
  if (typeof value === "string") {
    if (value.includes("\u0000")) throw validationFailed([{ path, message: "Contains a character that is not allowed" }]);
    return;
  }
  // Deeper than any real request body: the schema refuses it anyway.
  if (value === null || typeof value !== "object" || depth > 8) return;
  for (const [key, item] of Object.entries(value)) refuseNul(item, path ? `${path}.${key}` : key, depth + 1);
}

/**
 * Parses params / query / body / headers with Zod (unknown keys are stripped) and replaces the
 * request values with the parsed output. ZodErrors propagate to the error handler → 422.
 */
export function validate(schemas: ValidationSchemas): ValidatedHandler {
  const handler: ValidatedHandler = (req, _res, next) => {
    refuseNul(req.params, "");
    refuseNul(req.query, "");
    if (schemas.body) refuseNul(req.body, "");
    const parsed: ParsedInput = {
      params: schemas.params ? schemas.params.parse(req.params) : req.params,
      query: schemas.query ? schemas.query.parse(req.query) : req.query,
      body: schemas.body ? schemas.body.parse(req.body ?? {}) : undefined,
      headers: schemas.headers ? schemas.headers.parse(req.headers) : undefined,
    };
    (req as WithInput)[INPUT] = parsed;
    if (schemas.params) req.params = parsed.params as Request["params"];
    // Express 5: req.query is a getter, so it has to be redefined rather than assigned.
    if (schemas.query) Object.defineProperty(req, "query", { value: parsed.query, writable: true });
    if (schemas.body) req.body = parsed.body;
    next();
  };
  handler[VALIDATED] = true;
  return handler;
}

/**
 * Typed access to what `validate()` parsed. The type arguments must match the route's schemas.
 */
export function input<Body = unknown, Query = unknown, Params = unknown, Headers = unknown>(
  req: Request,
): { body: Body; query: Query; params: Params; headers: Headers } {
  const parsed = (req as WithInput)[INPUT];
  if (!parsed) throw new Error("input() used on a route without validate()");
  return parsed as { body: Body; query: Query; params: Params; headers: Headers };
}
