import "server-only";
import { viewPrefix } from "@/lib/view-as";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { MeResponse } from "@hope/shared";
import { apiFetch } from "@/lib/api-client";
import { isApiError } from "@/lib/problem";
import { loginUrl } from "@/lib/safe-next";

/** Header set by `proxy.ts` with the path + query of the current request. */
export const PATH_HEADER = "x-hope-path";

/**
 * The signed-in user + permission list, or null when there is no valid session.
 * Deduplicated per request with React `cache()`.
 */
export const getSession = cache(async (): Promise<MeResponse | null> => {
  try {
    return await apiFetch<MeResponse>("/auth/me");
  } catch (error) {
    if (isApiError(error) && [401, 403].includes(error.status) && viewPrefix((await headers()).get(PATH_HEADER) ?? "")) redirect("/view-as/ended");
    if (isApiError(error) && error.status === 401) return null;
    // A session without two-step for a role that requires it (the requirement was switched on, or
    // the role changed): sign in again; the authenticator set-up follows the password step.
    if (isApiError(error) && error.slug === "mfa-required") redirect(loginUrl((await headers()).get(PATH_HEADER), "two-step"));
    throw error;
  }
});

/** Like getSession, but sends anonymous visitors to the login screen. */
export async function requireSession(): Promise<MeResponse> {
  const session = await getSession();
  if (session) return session;
  const path = (await headers()).get(PATH_HEADER);
  redirect(loginUrl(path));
}
