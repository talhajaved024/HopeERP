import type { DonorLinkCheck, DonorLinkStatus, DonorLogin, DonorRegister, DonorResetPassword, DonorSession, DonorVerify } from "@hope/shared";
import { donorPost } from "@/lib/donor-client";
import { isApiError } from "@/lib/problem";

export const donorLogin = (body: DonorLogin) => donorPost<{ donor: DonorSession }>("/auth/login", body);
export const donorRegister = (body: DonorRegister) => donorPost("/auth/register", body);
export const donorVerifyEmail = (body: DonorVerify) => donorPost<{ donor: DonorSession }>("/auth/verify-email", body);
export const donorResendVerification = (email: string) => donorPost("/auth/resend-verification", { email });
export const donorForgotPassword = (email: string) => donorPost("/auth/forgot-password", { email });
export const donorResetPassword = (body: DonorResetPassword) => donorPost("/auth/reset-password", body);
export const donorLogout = () => donorPost("/auth/logout");
/** Whether an emailed link is still usable, and until when (422 when it is not). Does not use it up. */
export const donorCheckLink = (body: DonorLinkCheck) => donorPost<DonorLinkStatus>("/auth/check-link", body);

function retryHint(seconds: number | null): string {
  if (seconds === null) return "Please wait a few minutes and try again.";
  if (seconds < 90) return `Please try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  return `Please try again in about ${Math.ceil(seconds / 60)} minutes.`;
}

/** The address has an account that was never confirmed (only answered after the right password). */
export function isEmailNotVerified(error: unknown): boolean {
  return isApiError(error) && error.slug === "email-not-verified";
}

/** Deliberately generic: never says whether the address exists or which part was wrong. */
export function donorLoginError(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 429) return `Too many sign-in attempts. ${retryHint(error.retryAfter)}`;
    if (error.slug === "blocked") return "Sign-in from your network is blocked at the moment. Please contact HOPE Club.";
    if ([401, 403, 422].includes(error.status)) return "Invalid email, Donor ID or password";
  }
  return "We couldn't sign you in right now. Please try again.";
}

/** The message for one field from a 422 answer, if the API named that field. */
export function fieldMessage(error: unknown, path: string): string | null {
  if (!isApiError(error) || error.status !== 422) return null;
  return error.problem.errors?.find((e) => e.path === path)?.message ?? null;
}

export function tooManyRequests(error: unknown): string | null {
  return isApiError(error) && error.status === 429 ? `Too many requests. ${retryHint(error.retryAfter)}` : null;
}
