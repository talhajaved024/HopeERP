import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { toast } from "@/components/ui/toaster";
import { isApiError } from "@/lib/problem";

/**
 * Maps `errors[].path` of a validation problem onto form fields.
 * Returns the number of errors that landed on a known field.
 */
export function applyProblemToForm<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): number {
  if (!isApiError(error) || !error.problem.errors) return 0;
  let applied = 0;
  let focused = false;
  for (const fieldError of error.problem.errors) {
    // The API reports paths relative to the body; tolerate a "body." prefix.
    const path = fieldError.path.replace(/^body\./, "");
    const match = fields.find((f) => f === path);
    if (!match) continue;
    setError(match, { type: "server", message: fieldError.message }, { shouldFocus: !focused });
    focused = true;
    applied += 1;
  }
  return applied;
}

/** Shows the problem's `title` / `detail` in a toast. */
export function toastProblem(error: unknown, fallbackTitle = "Something went wrong"): void {
  if (isApiError(error)) {
    const { title, detail, requestId } = error.problem;
    if (error.status === 401) return; // the client is already redirecting to /login
    const retry =
      error.slug === "rate-limited" && error.retryAfter !== null
        ? `Try again in ${error.retryAfter} second${error.retryAfter === 1 ? "" : "s"}.`
        : null;
    const description = [detail, retry, error.status >= 500 && requestId ? `Reference: ${requestId}` : null]
      .filter(Boolean)
      .join(" ");
    toast.error(title || fallbackTitle, { description: description || undefined });
    return;
  }
  toast.error(fallbackTitle);
}
