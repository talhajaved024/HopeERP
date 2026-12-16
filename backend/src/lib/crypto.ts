import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import argon2 from "argon2";
import { getEnv } from "../config/env";

export function sha256(input: string | Buffer): Buffer {
  return createHash("sha256").update(input).digest();
}

/** 32 random bytes, base64url — refresh tokens, reset tokens. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ---------- Passwords: argon2id + pepper -----------------------------

const ARGON_OPTIONS = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 };

/** HMAC-SHA256 with the server-side pepper before hashing (docs/02-backend.md §5). */
function pepper(secret: string): Buffer {
  return createHmac("sha256", getEnv().passwordPepper).update(secret).digest();
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(pepper(password), ARGON_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, pepper(password));
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/** Burns the same work as a real verification so unknown emails are not distinguishable by timing. */
export async function verifyDummyPassword(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomToken());
  await verifyPassword(await dummyHash, password);
}

// ---------- Field encryption: AES-256-GCM ----------------------------
// Layout: iv (12) | auth tag (16) | ciphertext

export function encryptField(plaintext: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEnv().fieldEncryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptField(payload: Buffer): string {
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const decipher = createDecipheriv("aes-256-gcm", getEnv().fieldEncryptionKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
}

// ---------- Signed values (CSRF tokens, pagination cursors) ----------

function sign(purpose: string, value: string): string {
  return createHmac("sha256", getEnv().cookieSecret)
    .update(`${purpose}\n${value}`)
    .digest("base64url");
}

/** `value.signature` — the purpose string keeps signatures from being reused across features. */
export function signValue(purpose: string, value: string): string {
  return `${value}.${sign(purpose, value)}`;
}

/** Returns the original value, or undefined if the signature does not verify. */
export function unsignValue(purpose: string, signed: string): string | undefined {
  const dot = signed.lastIndexOf(".");
  if (dot <= 0) return undefined;
  const value = signed.slice(0, dot);
  return safeEqual(signed.slice(dot + 1), sign(purpose, value)) ? value : undefined;
}
