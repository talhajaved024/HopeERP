import { COOKIE_VENDOR_CSRF, CSRF_HEADER, IDEMPOTENCY_HEADER, VENDOR_API_PREFIX } from "@hope/shared";
import { readCookie } from "./csrf";
import { ApiError, networkProblem, readErrorResponse } from "./problem";

interface Options {
  method?: "POST" | "DELETE" | "GET";
  body?: unknown;
  signal?: AbortSignal;
  idempotencyKey?: string;
}

async function send(path: string, { method = "GET", body, signal, idempotencyKey }: Options) {
  const headers = new Headers({ accept: "application/json" });
  if (method !== "GET") {
    const csrf = readCookie(document.cookie, COOKIE_VENDOR_CSRF);
    if (csrf) headers.set(CSRF_HEADER, csrf);
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  if (idempotencyKey) headers.set(IDEMPOTENCY_HEADER, idempotencyKey);
  try {
    return await fetch("/bff" + VENDOR_API_PREFIX + path, {
      method, headers, body: JSON.stringify(body), signal, credentials: "same-origin", cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(networkProblem());
  }
}

let renewing: Promise<Response> | undefined;

// A long upload may outlive the access cookie. Share refresh, then re-read CSRF on the retry.
// Never replay a password or setup attempt, including the five-try code check.
export async function vendorRequest<T = void>(path: string, options: Options = {}): Promise<T> {
  let response = await send(path, options);
  if (!path.startsWith("/auth/") && response.status === 401) {
    renewing ??= send("/auth/refresh", { method: "POST" }).finally(() => { renewing = undefined; });
    const renewed = await renewing;
    response = renewed.ok ? await send(path, options) : renewed.clone();
  }
  // After expiry or sign-out in another tab a write can fail CSRF before reaching authentication.
  const protectedCall = !path.startsWith("/auth/") || path === "/auth/logout";
  if (protectedCall && (response.status === 401 || (response.status === 403 && !readCookie(document.cookie, COOKIE_VENDOR_CSRF))))
    window.location.replace("/vendor/login");
  if (!response.ok) throw await readErrorResponse(response);
  return response.status === 204 ? undefined as T : await response.json() as T;
}
