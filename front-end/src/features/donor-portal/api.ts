import { donorPost } from "@/lib/donor-client";
import { isApiError } from "@/lib/problem";

/**
 * The only things a signed-in donor's browser writes: "I have read this announcement".
 * The donor's pages are rendered on the server; these two calls come from buttons on them.
 */
async function withFreshSession(call: () => Promise<void>): Promise<void> {
  try {
    await call();
  } catch (error) {
    // The page may have been open longer than the 15-minute access cookie: renew once, try again.
    if (!isApiError(error) || error.status !== 401) throw error;
    await donorPost("/auth/refresh");
    await call();
  }
}

export const markAnnouncementRead = (id: string) => withFreshSession(() => donorPost(`/announcements/${encodeURIComponent(id)}/read`));
export const markAllAnnouncementsRead = () => withFreshSession(() => donorPost("/announcements/read-all"));
