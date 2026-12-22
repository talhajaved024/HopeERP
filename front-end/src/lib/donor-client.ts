import { COOKIE_DONOR_CSRF, CSRF_HEADER, DONOR_API_PREFIX, IDEMPOTENCY_HEADER } from "@hope/shared";
import { readCookie } from "@/lib/csrf";
import { ApiError, networkProblem, readErrorResponse } from "@/lib/problem";

/**
 * Browser-side calls for the donor portal, through the portal's own `/bff` (never the API host).
 * Separate from `bff-client.ts` on purpose: donors have their own cookies and CSRF token, and
 * nothing here ever touches a staff session. The donor's pages are rendered on the server, so
 * the browser uses this for donor forms and submissions, sign-out and announcement read marks.
 */
const BASE = `/bff${DONOR_API_PREFIX}`;

/** Where the browser is sent to start Google sign-in (a plain navigation, not a fetch). */
export const GOOGLE_START_URL = `${BASE}/auth/google/start`;
export const reportDownloadUrl = (id: string) => `${BASE}/projects/${encodeURIComponent(id)}/completion-report`;
export const receiptDownloadUrl = (receiptId: string) => `${BASE}/receipts/${encodeURIComponent(receiptId)}/download`;

export async function donorPost<T = void>(
  path: string,
  body?: unknown,
  options: { signal?: AbortSignal; idempotencyKey?: string } = {},
): Promise<T> {
  const headers = new Headers({ accept: "application/json" });
  if (body !== undefined) headers.set("content-type", "application/json");
  const csrf = typeof document === "undefined" ? null : readCookie(document.cookie, COOKIE_DONOR_CSRF);
  if (csrf) headers.set(CSRF_HEADER, csrf);
  if (options.idempotencyKey) headers.set(IDEMPOTENCY_HEADER, options.idempotencyKey);

  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      signal: options.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(networkProblem());
  }
  if (!response.ok) throw await readErrorResponse(response);
  if (response.status === 204 || response.status === 202) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
