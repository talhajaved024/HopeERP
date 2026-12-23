import { randomUUID } from "node:crypto";
import { importPKCS8, importSPKI, jwtVerify, SignJWT, type CryptoKey } from "jose";
import { userRoleSchema, type UserRole } from "@hope/shared";
import { getEnv } from "../config/env";

const ALG = "EdDSA";
const ISSUER = "hope-api";
const AUD_ACCESS = "hope-portal";
const AUD_MFA = "hope-mfa";
/** Donor portal sessions: a different audience, so a donor token is never a staff token. */
const AUD_DONOR = "hope-donor";
/** Vendor portal sessions, for the same reason. */
const AUD_VENDOR = "hope-vendor";

export const ACCESS_TTL_SECONDS = 15 * 60;
export const MFA_TICKET_TTL_SECONDS = 5 * 60;

let keys: Promise<{ privateKey: CryptoKey; publicKey: CryptoKey }> | undefined;

function loadKeys() {
  keys ??= (async () => {
    const env = getEnv();
    return {
      privateKey: await importPKCS8(env.jwtPrivateKeyPem, ALG),
      publicKey: await importSPKI(env.jwtPublicKeyPem, ALG),
    };
  })();
  return keys;
}

/** Fails fast at boot when the configured keys are not a usable Ed25519 pair. */
export async function assertKeysUsable(): Promise<void> {
  await loadKeys();
}

// ---------- Access token ---------------------------------------------

export interface AccessClaims {
  sub: string;
  role: UserRole;
  sid: string;
  mfa: boolean;
}

export async function signAccess(claims: AccessClaims): Promise<string> {
  const { privateKey } = await loadKeys();
  return new SignJWT({ role: claims.role, sid: claims.sid, mfa: claims.mfa })
    .setProtectedHeader({ alg: ALG })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUD_ACCESS)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
    .sign(privateKey);
}

/** Returns the claims, or undefined for a missing/invalid/expired token (never throws). */
export async function verifyAccess(token: string | undefined): Promise<AccessClaims | undefined> {
  if (!token) return undefined;
  try {
    const { publicKey } = await loadKeys();
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: [ALG],
      issuer: ISSUER,
      audience: AUD_ACCESS,
    });
    const role = userRoleSchema.safeParse(payload.role);
    if (
      typeof payload.sub !== "string" ||
      typeof payload.sid !== "string" ||
      typeof payload.mfa !== "boolean" ||
      !role.success
    ) {
      return undefined;
    }
    return { sub: payload.sub, role: role.data, sid: payload.sid, mfa: payload.mfa };
  } catch {
    return undefined;
  }
}

// ---------- Portal access tokens: donors and vendors ---------------------

export interface PortalAccessClaims {
  /** The donor account, or the vendor. */
  sub: string;
  /** Session (refresh-token family) id. */
  sid: string;
}

async function signPortalAccess(audience: string, claims: PortalAccessClaims): Promise<string> {
  const { privateKey } = await loadKeys();
  return new SignJWT({ sid: claims.sid })
    .setProtectedHeader({ alg: ALG })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
    .sign(privateKey);
}

/** Returns the claims, or undefined for a missing/invalid/expired token (never throws). */
async function verifyPortalAccess(audience: string, token: string | undefined): Promise<PortalAccessClaims | undefined> {
  if (!token) return undefined;
  try {
    const { publicKey } = await loadKeys();
    const { payload } = await jwtVerify(token, publicKey, { algorithms: [ALG], issuer: ISSUER, audience });
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string") return undefined;
    return { sub: payload.sub, sid: payload.sid };
  } catch {
    return undefined;
  }
}

export const signDonorAccess = (claims: PortalAccessClaims) => signPortalAccess(AUD_DONOR, claims);
export const verifyDonorAccess = (token: string | undefined) => verifyPortalAccess(AUD_DONOR, token);
export const signVendorAccess = (claims: PortalAccessClaims) => signPortalAccess(AUD_VENDOR, claims);
export const verifyVendorAccess = (token: string | undefined) => verifyPortalAccess(AUD_VENDOR, token);

// ---------- MFA ticket (5-minute, issued after the password step) ----

export interface MfaTicket {
  sub: string;
  /** Single-use: recorded when it completes a sign-in (auth/repository.ts `claimMfa`). */
  jti: string;
  /** Encrypted (base64) TOTP secret awaiting confirmation — present only during enrolment. */
  pendingSecret?: string;
}

export async function signMfaTicket(sub: string, pendingSecret?: string): Promise<string> {
  const { privateKey } = await loadKeys();
  return new SignJWT(pendingSecret ? { pend: pendingSecret } : {})
    .setProtectedHeader({ alg: ALG })
    .setSubject(sub)
    .setJti(randomUUID())
    .setIssuer(ISSUER)
    .setAudience(AUD_MFA)
    .setIssuedAt()
    .setExpirationTime(`${MFA_TICKET_TTL_SECONDS}s`)
    .sign(privateKey);
}

export async function verifyMfaTicket(token: string): Promise<MfaTicket | undefined> {
  try {
    const { publicKey } = await loadKeys();
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: [ALG],
      issuer: ISSUER,
      audience: AUD_MFA,
    });
    if (typeof payload.sub !== "string" || typeof payload.jti !== "string") return undefined;
    return {
      sub: payload.sub,
      jti: payload.jti,
      ...(typeof payload.pend === "string" ? { pendingSecret: payload.pend } : {}),
    };
  } catch {
    return undefined;
  }
}
