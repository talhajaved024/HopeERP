import type { Request, RequestHandler } from "express";
import { Redis } from "ioredis";
import {
  RateLimiterMemory,
  RateLimiterRedis,
  RateLimiterRes,
  type RateLimiterAbstract,
} from "rate-limiter-flexible";
import { getEnv } from "../config/env";
import { logger } from "../lib/logger";
import { rateLimited } from "../lib/problem";
import { isAllowlisted, normaliseIp } from "../modules/security/monitor";
import { resolveUser } from "./authenticate";

let redis: Redis | undefined;

function valkey(): Redis | undefined {
  const url = getEnv().valkeyUrl;
  if (!url) return undefined;
  if (!redis) {
    redis = new Redis(url, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
    let warned = false;
    redis.on("error", (err: Error) => {
      // One line, not one per reconnect attempt; limits fall back to memory meanwhile.
      if (!warned) logger.warn({ err: err.message }, "Valkey unavailable — using in-memory limits");
      warned = true;
    });
    redis.on("ready", () => {
      warned = false;
    });
  }
  return redis;
}

/**
 * Opens the Valkey connection before the server accepts traffic. Limiters created while the
 * connection is still being established would count their first requests in the in-memory
 * fallback, splitting one limit across two stores. Never fatal: without Valkey the API still
 * runs, on in-memory limits.
 */
export async function initRateLimitStore(timeoutMs = 3000): Promise<boolean> {
  const client = valkey();
  if (!client) return false;
  if (client.status === "ready") return true;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    client.once("ready", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

export async function closeRateLimitStore(): Promise<void> {
  if (redis) await redis.quit().catch(() => undefined);
  redis = undefined;
}

/**
 * Valkey-backed limiter shared by all API instances. Without VALKEY_URL (tests, minimal local
 * dev), or while Valkey is unreachable, an in-memory limiter with the same limits is used.
 */
function createLimiter(keyPrefix: string, points: number, durationSeconds: number) {
  const memory = new RateLimiterMemory({ keyPrefix, points, duration: durationSeconds });
  const client = valkey();
  const limiter: RateLimiterAbstract = client
    ? new RateLimiterRedis({
        storeClient: client,
        keyPrefix: `hope:rl:${keyPrefix}`,
        points,
        duration: durationSeconds,
        insuranceLimiter: memory,
      })
    : memory;
  return limiter;
}

/** Consumes one point (or `points`); throws 429 (with Retry-After) when the key is over its limit. */
async function consume(limiter: RateLimiterAbstract, key: string, points = 1): Promise<void> {
  try {
    await limiter.consume(key, points);
  } catch (rejection) {
    if (rejection instanceof RateLimiterRes) throw rateLimited(rejection.msBeforeNext / 1000);
    throw rejection;
  }
}

function ipOf(req: Request): string {
  return req.ip ?? "unknown";
}

/**
 * SECURITY_ALLOWLIST (the office's own address or network) is exempt from the per-IP limits:
 * hundreds of staff can share one office address, and limits meant for one attacker would lock
 * them all out. The per-account limits (5 tries per account and address, account lockout, the
 * per-user request budget, two-step code attempts) still apply to everyone.
 */
function perIpExempt(ip: string | null | undefined): boolean {
  const plain = normaliseIp(ip);
  return plain !== null && isAllowlisted(plain);
}

// ---------- Global: 300 req/min per user, or per IP when anonymous ---
let global: RateLimiterAbstract | undefined;

export const globalLimiter: RequestHandler = async (req, _res, next) => {
  global ??= createLimiter("global", 300, 60);
  const user = await resolveUser(req);
  if (user) await consume(global, `u:${user.id}`);
  else if (!perIpExempt(req.ip)) await consume(global, `ip:${ipOf(req)}`);
  next();
};

// ---------- Auth endpoints -------------------------------------------
let loginByIpEmail: RateLimiterAbstract | undefined;
let loginByIp: RateLimiterAbstract | undefined;
let mfaByUser: RateLimiterAbstract | undefined;
let passwordResetByIp: RateLimiterAbstract | undefined;

const FIFTEEN_MINUTES = 15 * 60;

/** 5 per 15 min per ip+email, plus 50 per 15 min per IP (docs/02-backend.md §5). */
export async function limitLogin(ip: string | null, email: string): Promise<void> {
  loginByIp ??= createLimiter("login-ip", 50, FIFTEEN_MINUTES);
  loginByIpEmail ??= createLimiter("login-ip-email", 5, FIFTEEN_MINUTES);
  if (!perIpExempt(ip)) await consume(loginByIp, ip ?? "unknown");
  await consume(loginByIpEmail, `${ip ?? "unknown"}|${email}`);
}

/** Bounds TOTP guessing: 10 code attempts per 15 min per account. */
export async function limitMfa(userId: string): Promise<void> {
  mfaByUser ??= createLimiter("mfa-user", 10, FIFTEEN_MINUTES);
  await consume(mfaByUser, userId);
}

let passwordChangeByUser: RateLimiterAbstract | undefined;

/** Bounds guessing of the current password from a hijacked session: 10 per 15 min per account. */
export async function limitPasswordChange(userId: string): Promise<void> {
  passwordChangeByUser ??= createLimiter("pwchange-user", 10, FIFTEEN_MINUTES);
  await consume(passwordChangeByUser, userId);
}

let exportByUser: RateLimiterAbstract | undefined;

/**
 * Exports: 30 per 10 minutes per person. Far more than anyone clicks, far fewer than a script
 * needs to keep the API and the portal busy producing whole-list downloads.
 */
export async function limitExport(userId: string): Promise<void> {
  exportByUser ??= createLimiter("export-user", 30, 10 * 60);
  await consume(exportByUser, userId);
}

let donorSignupByIp: RateLimiterAbstract | undefined;
let donorSignupByEmail: RateLimiterAbstract | undefined;

/**
 * Donor self-registration: 10 per hour per address, and 3 per hour per email address (each one
 * sends an email, so this is also what stops someone flooding a stranger's inbox).
 */
export async function limitDonorRegistration(ip: string | null, email: string): Promise<void> {
  donorSignupByIp ??= createLimiter("donor-signup-ip", 10, 60 * 60);
  donorSignupByEmail ??= createLimiter("donor-signup-email", 3, 60 * 60);
  await consume(donorSignupByIp, ip ?? "unknown");
  await consume(donorSignupByEmail, email);
}

const formLimits = {
  /** Every check says whether a number belongs to a donor, so this is what stops someone trying many. */
  phone: { address: [20, FIFTEEN_MINUTES], link: [300, 60 * 60] },
  upload: { address: [20, 60 * 60], link: [200, 60 * 60] },
  submit: { address: [10, 60 * 60], link: [100, 60 * 60] },
} as const;
const formLimiters = new Map<string, RateLimiterAbstract>();

/** The public donation form: per address, and per link however many addresses are used. */
export async function limitDonationForm(what: keyof typeof formLimits, ip: string | null, linkId: string): Promise<void> {
  const limiter = (by: "address" | "link") => {
    const name = `form-${what}-${by}`;
    const [points, seconds] = formLimits[what][by];
    let found = formLimiters.get(name);
    if (!found) formLimiters.set(name, (found = createLimiter(name, points, seconds)));
    return found;
  };
  if (!perIpExempt(ip)) await consume(limiter("address"), ip ?? "unknown");
  await consume(limiter("link"), linkId);
}

let vendorUploads: RateLimiterAbstract | undefined;

let vendorMegabytes: RateLimiterAbstract | undefined;
let vendorSends: RateLimiterAbstract | undefined;

/**
 * Upload links for a vendor: 300 an hour, and 5 GB in 24 hours, whether or not the files are ever used. The database
 * and the files share one disk, and storage refuses a file of another size than the link was made for.
 */
export async function limitVendorUpload(vendorId: string, bytes: number): Promise<void> {
  vendorUploads ??= createLimiter("vendor-upload", 300, 60 * 60);
  vendorMegabytes ??= createLimiter("vendor-upload-mb", 5000, 24 * 60 * 60);
  await consume(vendorUploads, vendorId);
  await consume(vendorMegabytes, vendorId, Math.ceil(bytes / 1_000_000));
}

/** Photos, videos and families a vendor sends for review: 400 an hour. */
export async function limitVendorSend(vendorId: string): Promise<void> {
  vendorSends ??= createLimiter("vendor-send", 400, 60 * 60);
  await consume(vendorSends, vendorId);
}

/** Forgot/reset password: 10 per 15 min per IP. */
export async function limitPasswordReset(ip: string | null): Promise<void> {
  passwordResetByIp ??= createLimiter("pwreset-ip", 10, FIFTEEN_MINUTES);
  // Not exempt for the office: resets are rare, and this is what stops reset-email floods.
  await consume(passwordResetByIp, ip ?? "unknown");
}
