import "server-only";
import type { DonorAuthConfig } from "@hope/shared";
import { donorApi } from "@/lib/donor-auth";

/** Whether "Continue with Google" is offered. Off when the API cannot be asked. */
export async function googleSignInEnabled(): Promise<boolean> {
  try {
    return (await donorApi<DonorAuthConfig>("/auth/config")).google;
  } catch {
    return false;
  }
}
