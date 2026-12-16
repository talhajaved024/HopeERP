import { isApiError } from "@/lib/problem";

function retryHint(seconds: number | null): string {
  if (seconds === null) return "Please wait a few minutes and try again.";
  if (seconds < 90) return `Please try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  return `Please try again in about ${Math.ceil(seconds / 60)} minutes.`;
}

/**
 * Deliberately generic: the message must not reveal whether the email exists,
 * the account is locked, or which part of the credentials was wrong.
 */
export function loginErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.slug === "rate-limited" || error.status === 429) {
      return `Too many sign-in attempts. ${retryHint(error.retryAfter)}`;
    }
    if (error.status === 401 || error.status === 403 || error.status === 422) {
      return "The email or password is incorrect.";
    }
  }
  return "We couldn't sign you in right now. Please try again.";
}

export function mfaErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.slug === "rate-limited" || error.status === 429) {
      return `Too many attempts. ${retryHint(error.retryAfter)}`;
    }
    if (error.status === 401 || error.status === 403 || error.status === 422) {
      return "That code didn't work. Check your authenticator app and try again, or sign in again if this keeps happening.";
    }
  }
  return "We couldn't verify the code right now. Please try again.";
}
