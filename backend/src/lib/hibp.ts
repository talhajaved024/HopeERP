import { createHash } from "node:crypto";
import { getEnv } from "../config/env";
import { logger } from "./logger";

const RANGE_URL = "https://api.pwnedpasswords.com/range/";

/**
 * Have I Been Pwned k-anonymity check: only the first 5 hex characters of the password's SHA-1
 * leave the server. Fails open (returns false) when the service cannot be reached, so an HIBP
 * outage never blocks password resets.
 */
export async function isBreachedPassword(password: string): Promise<boolean> {
  if (!getEnv().hibpCheck) return false;
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetch(RANGE_URL + prefix, {
      headers: { "Add-Padding": "true", "User-Agent": "hope-erp-api" },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) throw new Error(`HIBP responded ${res.status}`);
    for (const line of (await res.text()).split("\n")) {
      const [candidate, count] = line.trim().split(":");
      if (candidate === suffix) return Number(count) > 0;
    }
    return false;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "HIBP check unavailable; allowing password");
    return false;
  }
}
