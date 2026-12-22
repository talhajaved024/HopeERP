import type { FormSubmitted, ImagePresigned, PortalSubmitInput, ProofPresign } from "@hope/shared";
import { donorPost } from "@/lib/donor-client";
import { isApiError } from "@/lib/problem";

async function withFreshSession<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    // The page may have been open longer than the 15-minute access cookie: renew once, try again.
    if (!isApiError(error) || error.status !== 401) throw error;
    await donorPost("/auth/refresh");
    return call();
  }
}

export const markAnnouncementRead = (id: string) => withFreshSession(() => donorPost(`/announcements/${encodeURIComponent(id)}/read`));
export const markAllAnnouncementsRead = () => withFreshSession(() => donorPost("/announcements/read-all"));

export const presignDonorProof = (body: ProofPresign, signal: AbortSignal) =>
  withFreshSession(() => donorPost<ImagePresigned>("/donation-form/proof-uploads", body, { signal }));

export const submitDonation = (body: PortalSubmitInput, idempotencyKey: string) =>
  withFreshSession(() => donorPost<FormSubmitted>("/submissions", body, { idempotencyKey }));
