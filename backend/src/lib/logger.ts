import pino from "pino";
import { getEnv } from "../config/env";
import { serializeError } from "./safe-error";

/** Never log credentials or secrets (docs/02-backend.md §10 A09). */
export const REDACT_PATHS = [
  "req.headers.cookie",
  "req.headers.authorization",
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  "*.password",
  "*.code",
  "*.token",
  "*.totp",
  "*.ticket",
  "*.secret",
];

const env = getEnv();

export const logger = pino({
  level: env.logLevel,
  redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  // Database errors are logged from an allowlist, never with their bound values (SEC-004).
  serializers: { err: serializeError },
  ...(env.nodeEnv === "development"
    ? { transport: { target: "pino-pretty", options: { colorize: true, singleLine: true } } }
    : {}),
});

export type Logger = typeof logger;

/** a***@example.org — for the rare log line that needs to reference an address. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  return `${local[0]}***@${domain}`;
}

/** +92 *** ***4567 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length <= 4 ? "***" : `***${digits.slice(-4)}`;
}
