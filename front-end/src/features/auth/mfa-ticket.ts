/**
 * The MFA ticket returned by POST /auth/login is credential-like (it proves the password
 * step). It is held in module memory only — never in the URL, localStorage or
 * sessionStorage — so it dies with the tab or a reload, and the user simply signs in again.
 */
export interface PendingMfa {
  ticket: string;
  enrollmentRequired: boolean;
  /** Epoch ms after which the 5-minute ticket is certainly useless. */
  expiresAt: number;
}

const TICKET_TTL_MS = 5 * 60_000;

let pending: PendingMfa | null = null;

export function setPendingMfa(ticket: string, enrollmentRequired: boolean): void {
  pending = { ticket, enrollmentRequired, expiresAt: Date.now() + TICKET_TTL_MS };
}

export function getPendingMfa(): PendingMfa | null {
  if (pending && pending.expiresAt <= Date.now()) pending = null;
  return pending;
}

export function clearPendingMfa(): void {
  pending = null;
}
