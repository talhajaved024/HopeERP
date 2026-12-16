import type { AdminUser } from "@hope/shared";

// Roles, their labels and descriptions come from the database (GET /v1/lookups → useLookups()).

export type AccountStatus = "active" | "inactive" | "locked";

/** `now` is passed in so rendering stays pure. */
export function accountStatus(user: Pick<AdminUser, "isActive" | "lockedUntil">, now: number): AccountStatus {
  if (!user.isActive) return "inactive";
  if (user.lockedUntil) {
    const until = Date.parse(user.lockedUntil);
    if (!Number.isNaN(until) && until > now) return "locked";
  }
  return "active";
}
