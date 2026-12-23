import { sql } from "drizzle-orm";
import { db } from "../../db/client";

/**
 * Security audit M1: an access token is honoured only while its sign-in is still live — the
 * session family (`sid`) has an unrevoked refresh session, the account is active, and the account
 * still has the token's role. Without this, a token kept working for the rest of its 15 minutes
 * after a sign-out everywhere, a deactivation or a role change.
 *
 * Checked on every request, answered from a per-process cache for at most LIVE_CACHE_MS, so the
 * database sees one small indexed query per session per 15 seconds. Revocations made through this
 * process clear the cache at once (auth/repository.ts); other API processes notice within
 * LIVE_CACHE_MS.
 */
export const LIVE_CACHE_MS = 15_000;
const MAX_ENTRIES = 20_000;

interface Entry {
  userId: string;
  /** The role the account works with now while the session is live; null when it is not. */
  role: string | null;
  until: number;
}

const cache = new Map<string, Entry>();

/** The role the account works with now while session `sid` of `userId` is live, otherwise null. */
export async function liveSessionRole(sid: string, userId: string): Promise<string | null> {
  const now = Date.now();
  const hit = cache.get(sid);
  if (hit && hit.userId === userId && hit.until > now) return hit.role;

  const result = await db.execute<{ role: string }>(sql`
    SELECT u.effective_role AS role FROM app.users u
    WHERE u.id = ${userId}::uuid AND u.is_active
      AND EXISTS (
        SELECT 1 FROM app.refresh_sessions s
        WHERE s.family_id = ${sid}::uuid AND s.user_id = u.id AND s.revoked_at IS NULL
      )`);
  const role = result.rows[0]?.role ?? null;

  if (cache.size >= MAX_ENTRIES) {
    for (const [key, entry] of cache) if (entry.until <= now) cache.delete(key);
    if (cache.size >= MAX_ENTRIES) cache.clear();
  }
  cache.set(sid, { userId, role, until: now + LIVE_CACHE_MS });
  return role;
}

/** Forgets cached answers after sessions are revoked, so this process refuses the tokens at once. */
export function forgetLiveSessions(scope: { familyId?: string; userId?: string }): void {
  if (scope.familyId) cache.delete(scope.familyId);
  if (scope.userId) {
    for (const [key, entry] of cache) if (entry.userId === scope.userId) cache.delete(key);
  }
}

/** Tests: start from an empty cache. */
export function resetLiveSessions(): void {
  cache.clear();
}
