import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { DONOR_API_PREFIX } from "@hope/shared";
import { getEnv } from "../../config/env";
import { randomToken, safeEqual, signValue, unsignValue } from "../../lib/crypto";
import type { GoogleProfile } from "./service";

/**
 * "Continue with Google" for donors: OAuth 2.0 authorization-code flow with PKCE, done entirely
 * on the server. The browser is sent to Google and comes back with a one-time code; this module
 * exchanges it for Google's signed identity token and checks that token itself (signature,
 * issuer, audience, nonce, and that Google has verified the email address).
 */
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const FLOW_PURPOSE = "google-oauth";

export const GOOGLE_FLOW_SECONDS = 10 * 60;

export function isGoogleEnabled(): boolean {
  return getEnv().google !== undefined;
}

/** Must be registered, exactly, as an authorised redirect URI of the Google OAuth client. */
export function googleRedirectUri(): string {
  return `${getEnv().portalUrl}/bff${DONOR_API_PREFIX}/auth/google/callback`;
}

/** What is remembered (in a signed, httpOnly cookie) between leaving for Google and coming back. */
export interface GoogleFlow {
  state: string;
  nonce: string;
  verifier: string;
}

const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/** The Google address to send the browser to, and the cookie value to remember the attempt by. */
export function beginGoogleFlow(): { url: string; cookie: string } {
  const google = getEnv().google;
  if (!google) throw new Error("Google sign-in is not configured");
  const flow: GoogleFlow = { state: randomToken(24), nonce: randomToken(24), verifier: randomToken(48) };
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: challengeOf(flow.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  const payload = Buffer.from(JSON.stringify(flow)).toString("base64url");
  return { url: url.toString(), cookie: signValue(FLOW_PURPOSE, payload) };
}

/** The remembered attempt, when the cookie is ours and `state` is the one Google returned. */
export function readGoogleFlow(cookie: string | undefined, state: string | undefined): GoogleFlow | undefined {
  if (!cookie || !state) return undefined;
  const payload = unsignValue(FLOW_PURPOSE, cookie);
  if (!payload) return undefined;
  try {
    const flow = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<GoogleFlow>;
    if (typeof flow.state !== "string" || typeof flow.nonce !== "string" || typeof flow.verifier !== "string") return undefined;
    return safeEqual(flow.state, state) ? { state: flow.state, nonce: flow.nonce, verifier: flow.verifier } : undefined;
  } catch {
    return undefined;
  }
}

/** Turns the one-time code into a verified Google profile. */
export type GoogleExchange = (code: string, flow: GoogleFlow) => Promise<GoogleProfile>;

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

const exchangeWithGoogle: GoogleExchange = async (code, flow) => {
  const google = getEnv().google;
  if (!google) throw new Error("Google sign-in is not configured");

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: google.clientId,
      client_secret: google.clientSecret,
      redirect_uri: googleRedirectUri(),
      code_verifier: flow.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Google token endpoint answered ${response.status}`);
  const tokens = (await response.json()) as { id_token?: unknown };
  if (typeof tokens.id_token !== "string") throw new Error("Google returned no identity token");

  jwks ??= createRemoteJWKSet(new URL(JWKS_URL));
  const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: ISSUERS, audience: google.clientId });
  if (typeof payload.nonce !== "string" || !safeEqual(payload.nonce, flow.nonce)) throw new Error("Google identity token has the wrong nonce");
  if (payload.email_verified !== true || typeof payload.email !== "string" || typeof payload.sub !== "string") {
    throw new Error("Google did not return a verified email address");
  }
  return {
    sub: payload.sub,
    email: payload.email,
    name: typeof payload.name === "string" ? payload.name : null,
    hostedDomain: typeof payload.hd === "string" && payload.hd.length > 0 ? payload.hd : null,
  };
};

let exchange: GoogleExchange = exchangeWithGoogle;

export function exchangeGoogleCode(code: string, flow: GoogleFlow): Promise<GoogleProfile> {
  return exchange(code, flow);
}

/** Tests replace the call to Google; `undefined` restores the real one. */
export function setGoogleExchange(replacement: GoogleExchange | undefined): void {
  exchange = replacement ?? exchangeWithGoogle;
}
