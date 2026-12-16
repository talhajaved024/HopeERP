"use client";

import { RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/problem";

/** Inline error for a failed list/detail query, with the problem's title/detail and a retry. */
export function QueryError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const title = isApiError(error) ? error.problem.title : "Couldn't load this data";
  const detail = isApiError(error)
    ? error.status === 403
      ? "You don't have permission to view this."
      : (error.problem.detail ?? "Please try again.")
    : "Please try again.";

  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span className="tone-danger tone-soft mb-1 inline-flex size-11 items-center justify-center rounded-full border">
        <TriangleAlert className="size-5" aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      <p className="max-w-sm text-sm text-muted">{detail}</p>
      <Button variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
        <RotateCw aria-hidden="true" />
        Try again
      </Button>
    </div>
  );
}
