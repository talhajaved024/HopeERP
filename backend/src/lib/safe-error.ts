import { createHash } from "node:crypto";
import pino from "pino";

/**
 * How errors are written to the log (security assessment SEC-004).
 *
 * A failed query is reported by Drizzle as `Failed query: <sql>\nparams: <every bound value>`, and
 * PostgreSQL's own message and detail quote the offending values ("Key (email)=(…) already
 * exists", `invalid input syntax for type uuid: "…"`). Bound values are donor names, contact
 * details, password hashes and token hashes: none of it belongs in a log. Redacting named fields
 * does not help, because the values are inside one string.
 *
 * So a database error is logged from an allowlist: what failed (SQLSTATE, constraint, table,
 * column, a fingerprint of the SQL text) and where (stack frames), never its message, parameters
 * or detail. The request id on the same log line ties it to the request. Every other error is
 * logged as before.
 */

const SQLSTATE = /^[0-9A-Z]{5}$/;
const MAX_CAUSES = 5;
/** PostgreSQL error fields that name things in the schema, never data. */
const IDENTIFIER_FIELDS = ["severity", "schema", "table", "column", "dataType", "constraint", "routine"] as const;

export interface SafeDatabaseError {
  type: string;
  message: string;
  /** SQLSTATE, when the database answered (absent for a failure to reach it). */
  code?: string;
  /** First 16 hex characters of the SHA-256 of the SQL text: the same query fails the same way. */
  queryFingerprint?: string;
  /** Stack frames only; the first lines of a stack repeat the message. */
  stack?: string;
  severity?: string;
  schema?: string;
  table?: string;
  column?: string;
  dataType?: string;
  constraint?: string;
  routine?: string;
}

function chain(err: Error): Error[] {
  const links: Error[] = [];
  let current: unknown = err;
  while (current instanceof Error && links.length < MAX_CAUSES) {
    links.push(current);
    current = current.cause;
  }
  return links;
}

const isFailedQuery = (err: Error): err is Error & { query: string } =>
  typeof (err as { query?: unknown }).query === "string" && "params" in err;

const sqlState = (err: Error): string | undefined => {
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && SQLSTATE.test(code) ? code : undefined;
};

function frames(err: Error): string | undefined {
  const lines = (err.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/** The allowlisted description of a database error, or undefined when `err` is not one. */
export function describeDatabaseError(err: unknown): SafeDatabaseError | undefined {
  if (!(err instanceof Error)) return undefined;
  const links = chain(err);
  const failedQuery = links.find(isFailedQuery);
  const driver = links.find((link) => sqlState(link) !== undefined);
  if (!failedQuery && !driver) return undefined;

  const code = driver ? sqlState(driver) : undefined;
  const safe: SafeDatabaseError = {
    type: "DatabaseError",
    message: code ? `database error ${code}` : "database query failed",
  };
  if (code) safe.code = code;
  if (failedQuery) safe.queryFingerprint = createHash("sha256").update(failedQuery.query).digest("hex").slice(0, 16);
  if (driver) {
    for (const field of IDENTIFIER_FIELDS) {
      const value = (driver as unknown as Record<string, unknown>)[field];
      if (typeof value === "string" && value.length > 0) safe[field] = value.slice(0, 120);
    }
  }
  const stack = frames(err);
  if (stack) safe.stack = stack;
  return safe;
}

/**
 * The `err` serializer of every logger. pino-http hands over an already serialised error whose
 * `raw` is the original; plain strings (`{ err: err.message }`) pass through unchanged.
 */
export function serializeError(value: unknown): unknown {
  const raw = (value as { raw?: unknown } | null)?.raw;
  const err = raw instanceof Error ? raw : value;
  if (!(err instanceof Error)) return value;
  return describeDatabaseError(err) ?? pino.stdSerializers.err(err);
}

/**
 * For places that keep an error's text outside the log (a failed job's reason in the queue): an
 * error that says what failed without the values it failed on.
 */
export function withoutBoundValues(err: unknown): Error {
  const safe = describeDatabaseError(err);
  if (!safe) return err instanceof Error ? err : new Error(String(err));
  const clean = new Error(safe.message);
  clean.name = safe.type;
  if (safe.stack) clean.stack = `${safe.type}: ${safe.message}\n${safe.stack}`;
  return Object.assign(clean, { code: safe.code, constraint: safe.constraint, queryFingerprint: safe.queryFingerprint });
}
