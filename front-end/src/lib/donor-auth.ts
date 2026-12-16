import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { DONOR_API_PREFIX, type DonorAnnouncementList, type DonorSession } from "@hope/shared";
import { apiFetch } from "@/lib/api-client";
import { isApiError } from "@/lib/problem";
import { DONOR_LOGIN_URL } from "@/lib/donor-routes";

/** Server-side read from the donor portal API with the visitor's donor cookies. */
export const donorApi = <T>(path: string) => apiFetch<T>(`${DONOR_API_PREFIX}${path}`);

/** The signed-in donor, or null. Deduplicated per request. */
export const getDonor = cache(async (): Promise<DonorSession | null> => {
  try {
    return await donorApi<DonorSession>("/me");
  } catch (error) {
    if (isApiError(error) && error.status === 401) return null;
    throw error;
  }
});

/** Gate each page independently because layouts can persist across navigations. */
export async function donorData<T>(path: string) {
  const donor = await requireDonor();
  if (donor.state !== "active") return { donor, data: null };
  try {
    return { donor, data: await donorApi<T>(path) };
  } catch (error) {
    if (!isApiError(error) || error.status !== 403 || error.slug !== "donor-not-linked") throw error;
    // Bypass React's request cache when the link changed between reads.
    const fresh = await apiFetch<DonorSession>(`${DONOR_API_PREFIX}/me`, { signal: new AbortController().signal });
    if (fresh.state === "active") throw error;
    return { donor: fresh, data: null };
  }
}

/**
 * The club's announcements for the signed-in donor (the header bell and the home page read the
 * same answer). If they cannot be read, the donor's own pages still open, without them.
 */
export const getDonorAnnouncements = cache(async (): Promise<DonorAnnouncementList> => {
  try {
    return await donorApi<DonorAnnouncementList>("/announcements");
  } catch {
    return { data: [], unreadCount: 0 };
  }
});

/** Like getDonor, but sends anyone else to the donor sign-in page. */
export async function requireDonor(): Promise<DonorSession> {
  const donor = await getDonor();
  if (!donor) redirect(DONOR_LOGIN_URL);
  return donor;
}
