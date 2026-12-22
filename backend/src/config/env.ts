import { readFileSync } from "node:fs";
import { z } from "zod";
import { resolveConfigFile } from "./paths";

const csv = z
  .string()
  .transform((v) =>
    v
      .split(",")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean),
  )
  .pipe(z.array(z.url()).min(1));

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const secret = z.string().min(32, "must be at least 32 characters");

const rawSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8180),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /**
   * Direct connection (not through PgBouncer in transaction mode) for the live-notification
   * listener, which holds one LISTEN session open. Defaults to DATABASE_URL.
   */
  DATABASE_LISTEN_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  /** Optional outside production: rate limits fall back to process memory when unset. */
  VALKEY_URL: z.url({ protocol: /^rediss?$/ }).optional(),

  CORS_ORIGINS: csv,
  PORTAL_URL: z.url(),
  /** Addresses or networks (comma-separated, CIDR allowed) that are never blocked automatically. */
  SECURITY_ALLOWLIST: z.string().optional(),

  COOKIE_SECRET: secret,
  PASSWORD_PEPPER: secret,
  /** 32 random bytes, base64 — AES-256-GCM key for PII / TOTP secrets. */
  FIELD_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, {
    message: "must be 32 bytes, base64-encoded",
  }),

  /** Ed25519 PEMs, inline or as file paths (relative to the repository root). */
  JWT_PRIVATE_KEY: z.string().optional(),
  JWT_PUBLIC_KEY: z.string().optional(),
  JWT_PRIVATE_KEY_FILE: z.string().optional(),
  JWT_PUBLIC_KEY_FILE: z.string().optional(),

  /** Reject passwords found in Have I Been Pwned (k-anonymity range API) at set/reset. */
  HIBP_CHECK: bool.default(true),

  /** S3-compatible object storage (MinIO locally). All five are required together. */
  S3_ENDPOINT: z.url().optional(),
  S3_BUCKET: z.string().min(3).optional(),
  S3_ACCESS_KEY: z.string().min(1).optional(),
  S3_SECRET_KEY: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).default("us-east-1"),
  /** Server-side encryption header for uploads. MinIO without a KMS rejects it, so unset locally. */
  // Empty means "not set" (docker-compose.prod.yml passes `${S3_SSE:-}`): leave it unset for R2/B2.
  S3_SSE: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["AES256", "aws:kms"]).optional()),

  /** Virus scanner for uploaded PDFs (ClamAV's clamd). Required in production; elsewhere unset = not scanned. */
  CLAMAV_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^tcp:\/\/[^/:]+:\d+$/, "must look like tcp://host:3310").optional()),

  /** Outgoing mail (Mailpit locally, SES/Resend in production). */
  MAIL_FROM: z.string().min(3).default("HOPE Club <no-reply@hopeclub.local>"),
  SMTP_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url({ protocol: /^smtps?$/ }).optional()),
  /**
   * Gmail as the sender (owner's choice, 16 Dec 2026): the account's address and a Google "app
   * password" (Google Account → Security → 2-Step Verification → App passwords; spaces are
   * ignored). Both or neither. When set they win over SMTP_URL, and mail goes out from this
   * address under MAIL_FROM's display name (Gmail rewrites any other From address).
   */
  GMAIL_USER: z.preprocess((v) => (v === "" ? undefined : v), z.email().optional()),
  GMAIL_APP_PASSWORD: z.preprocess(
    (v) => (typeof v === "string" ? (v.replace(/\s+/g, "") || undefined) : v),
    z.string().min(8).optional(),
  ),

  /**
   * Google sign-in for the donor portal (OAuth 2.0 client of type "Web application"). Both or
   * neither; without them the donor sign-in page offers email and password only.
   */
  GOOGLE_CLIENT_ID: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(10).optional()),
  GOOGLE_CLIENT_SECRET: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(10).optional()),

  /**
   * WhatsApp sending (owner's request, 16 Dec 2026): the club's "Whatix" service, which sends
   * from one fixed WhatsApp number. The key is a server secret ("wxk_…"); without it, receipts
   * cannot be sent on WhatsApp and the portal says so. Also read as lower-case
   * `whatsapp_api_key`, the name it was first given in .env.
   */
  WHATSAPP_API_KEY: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().min(16).optional()),
  WHATSAPP_API_URL: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.url({ protocol: /^https?$/ }).default("https://whatix.brandmatrix.net/api/external/v1"),
  ),

  /** Printed on receipts and reports. */
  ORG_NAME: z.string().min(1).default("HOPE Club"),
  ORG_ADDRESS: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().min(3).default("143-B, BOR Society, Johar Town, Lahore, Punjab"),
  ),
  ORG_CONTACT: z.string().optional(),
  /**
   * Printed on receipts (the club's paper receipt, owner's sample of 16 Dec 2026): the name in the
   * thank-you line, the queries contact, the footer and the stamp's number. Empty = the default.
   */
  ORG_FULL_NAME: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).default("Hope Club Pakistan")),
  ORG_EMAIL: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(3).default("Support@hopeclub.pk")),
  ORG_PHONE: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(7).default("+92-326-0666778")),
  ORG_WEBSITE: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(3).default("www.hopeclub.pk")),

  /** PNG/JPEG/SVG logo, path relative to the repository root. */
  ORG_LOGO_FILE: z.string().optional(),
});

export interface S3Config {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region: string;
  sse: "AES256" | "aws:kms" | undefined;
}

export interface Env {
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  port: number;
  logLevel: string;
  databaseUrl: string;
  databaseListenUrl: string | undefined;
  valkeyUrl: string | undefined;
  corsOrigins: string[];
  portalUrl: string;
  securityAllowlist: string[];
  cookieSecret: string;
  passwordPepper: string;
  fieldEncryptionKey: Buffer;
  jwtPrivateKeyPem: string;
  jwtPublicKeyPem: string;
  hibpCheck: boolean;
  /** Undefined when object storage is not configured (documents cannot be generated). */
  s3: S3Config | undefined;
  /** Undefined: uploaded PDFs are not scanned (never in production). */
  clamavUrl: string | undefined;
  mailFrom: string;
  smtpUrl: string | undefined;
  /** Gmail sender (GMAIL_USER, GMAIL_APP_PASSWORD); wins over smtpUrl. */
  gmail: { user: string; appPassword: string } | undefined;
  /** Undefined when Google sign-in is not configured. */
  google: { clientId: string; clientSecret: string } | undefined;
  /** Undefined when WhatsApp sending (WHATSAPP_API_KEY) is not configured. */
  whatsapp: { apiUrl: string; apiKey: string } | undefined;
  org: {
    name: string;
    address: string;
    contact: string | undefined;
    logoFile: string | undefined;
    /** Receipt wording and contacts (defaults from the club's paper receipt). */
    fullName: string;
    email: string;
    phone: string;
    website: string;
  };
}

export class EnvError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join("\n  - ")}`);
    this.name = "EnvError";
  }
}


function readPem(
  inline: string | undefined,
  file: string | undefined,
  name: string,
  issues: string[],
): string {
  if (inline) return inline.replace(/\\n/g, "\n");
  if (file) {
    try {
      return readFileSync(resolveConfigFile(file), "utf8");
    } catch {
      issues.push(`${name}_FILE: cannot read key file (run \`npm run keys:generate\`)`);
      return "";
    }
  }
  issues.push(`${name}: set ${name} or ${name}_FILE`);
  return "";
}

/** Parses and validates configuration. Throws EnvError listing every problem. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = rawSchema.safeParse({
    ...source,
    WHATSAPP_API_KEY: source.WHATSAPP_API_KEY ?? source.whatsapp_api_key,
  });
  const issues: string[] = parsed.success
    ? []
    : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);

  const raw = parsed.success ? parsed.data : undefined;
  const jwtPrivateKeyPem = readPem(
    source.JWT_PRIVATE_KEY,
    source.JWT_PRIVATE_KEY_FILE,
    "JWT_PRIVATE_KEY",
    issues,
  );
  const jwtPublicKeyPem = readPem(
    source.JWT_PUBLIC_KEY,
    source.JWT_PUBLIC_KEY_FILE,
    "JWT_PUBLIC_KEY",
    issues,
  );

  if (raw?.NODE_ENV === "production" && !raw.VALKEY_URL) {
    issues.push("VALKEY_URL: required in production");
  }
  const s3Keys = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"] as const;
  const s3Set = raw ? s3Keys.filter((key) => raw[key] !== undefined) : [];
  if (raw && s3Set.length > 0 && s3Set.length < s3Keys.length) {
    issues.push(`${s3Keys.filter((key) => !s3Set.includes(key)).join(", ")}: set all S3_* variables or none`);
  }
  if (raw?.NODE_ENV === "production") {
    if (s3Set.length === 0) issues.push("S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY: required in production");
    if (!raw.CLAMAV_URL) issues.push("CLAMAV_URL: required in production");
    if (!raw.SMTP_URL && !raw.GMAIL_USER) issues.push("SMTP_URL or GMAIL_USER and GMAIL_APP_PASSWORD: required in production");
  }
  if (raw && Boolean(raw.GMAIL_USER) !== Boolean(raw.GMAIL_APP_PASSWORD)) {
    issues.push("GMAIL_USER, GMAIL_APP_PASSWORD: set both or neither");
  }
  if (raw && Boolean(raw.GOOGLE_CLIENT_ID) !== Boolean(raw.GOOGLE_CLIENT_SECRET)) {
    issues.push("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: set both or neither");
  }
  if (!raw || issues.length > 0) throw new EnvError(issues);

  return {
    nodeEnv: raw.NODE_ENV,
    isProduction: raw.NODE_ENV === "production",
    port: raw.PORT,
    logLevel: raw.NODE_ENV === "test" && !source.LOG_LEVEL ? "silent" : raw.LOG_LEVEL,
    databaseUrl: raw.DATABASE_URL,
    databaseListenUrl: raw.DATABASE_LISTEN_URL,
    valkeyUrl: raw.VALKEY_URL,
    corsOrigins: raw.CORS_ORIGINS,
    portalUrl: raw.PORTAL_URL.replace(/\/$/, ""),
    securityAllowlist: (raw.SECURITY_ALLOWLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    cookieSecret: raw.COOKIE_SECRET,
    passwordPepper: raw.PASSWORD_PEPPER,
    fieldEncryptionKey: Buffer.from(raw.FIELD_ENCRYPTION_KEY, "base64"),
    jwtPrivateKeyPem,
    jwtPublicKeyPem,
    hibpCheck: raw.HIBP_CHECK,
    s3:
      raw.S3_ENDPOINT && raw.S3_BUCKET && raw.S3_ACCESS_KEY && raw.S3_SECRET_KEY
        ? {
            endpoint: raw.S3_ENDPOINT.replace(/\/$/, ""),
            bucket: raw.S3_BUCKET,
            accessKey: raw.S3_ACCESS_KEY,
            secretKey: raw.S3_SECRET_KEY,
            region: raw.S3_REGION,
            sse: raw.S3_SSE,
          }
        : undefined,
    clamavUrl: raw.CLAMAV_URL,
    mailFrom: raw.MAIL_FROM,
    smtpUrl: raw.SMTP_URL,
    gmail:
      raw.GMAIL_USER && raw.GMAIL_APP_PASSWORD
        ? { user: raw.GMAIL_USER, appPassword: raw.GMAIL_APP_PASSWORD }
        : undefined,
    google:
      raw.GOOGLE_CLIENT_ID && raw.GOOGLE_CLIENT_SECRET
        ? { clientId: raw.GOOGLE_CLIENT_ID, clientSecret: raw.GOOGLE_CLIENT_SECRET }
        : undefined,
    whatsapp: raw.WHATSAPP_API_KEY
      ? { apiUrl: raw.WHATSAPP_API_URL.replace(/\/$/, ""), apiKey: raw.WHATSAPP_API_KEY }
      : undefined,
    org: {
      name: raw.ORG_NAME,
      address: raw.ORG_ADDRESS,
      contact: raw.ORG_CONTACT,
      logoFile: raw.ORG_LOGO_FILE,
      fullName: raw.ORG_FULL_NAME,
      email: raw.ORG_EMAIL,
      phone: raw.ORG_PHONE,
      website: raw.ORG_WEBSITE,
    },
  };
}

let cached: Env | undefined;

/** Validated configuration, loaded once. server.ts calls this first and exits on EnvError. */
export function getEnv(): Env {
  cached ??= loadEnv();
  return cached;
}
