import type { ProjectStatus } from "./constants";

/**
 * What a project needs before it may move to a status (owner's rules, 29 Nov 2026). One
 * definition used by the API, which enforces it, and by the portal, which uses it to explain a
 * refusal before sending anything. "Funds" are the donations allocated to the project.
 *
 *   planned, cancelled  nothing
 *   in_progress         at least one allocation
 *   funded              an estimated cost, and allocations that reach it
 *   completed           an estimated cost and at least one allocation; allocations below the
 *                       estimated cost are allowed only with a written reason
 */
export const COMPLETION_REASON_MIN = 10;
export const COMPLETION_REASON_MAX = 1000;

/** A project is created before any donation can be allocated to it, so it starts in one of these. */
export const INITIAL_PROJECT_STATUSES: readonly ProjectStatus[] = ["planned", "cancelled"];

export interface ProjectFundingFigures {
  /** Decimal string, or null when no estimate has been entered. */
  estimatedCost: string | null;
  /** Sum of the allocations, as a decimal string. */
  allocated: string;
}

export type ProjectStatusCheck =
  /** Allowed. `shortfall` is set when completing needs a written reason (allocated < estimate). */
  | { ok: true; shortfall: string | null }
  /** Refused; `field` is the form field the message belongs to. */
  | { ok: false; field: "status" | "estimatedCost"; message: string };

/** Exact comparison of money strings (numeric(14,2)) without floating point. */
function toCents(amount: string | null): bigint {
  if (!amount) return 0n;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!match) return 0n;
  return BigInt(match[1] ?? "0") * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
}

function fromCents(cents: bigint): string {
  const whole = cents / 100n;
  return `${whole}.${String(cents % 100n).padStart(2, "0")}`;
}

export function checkProjectStatus(target: ProjectStatus, funding: ProjectFundingFigures): ProjectStatusCheck {
  const estimate = toCents(funding.estimatedCost);
  const allocated = toCents(funding.allocated);
  const noEstimate: ProjectStatusCheck = {
    ok: false,
    field: "estimatedCost",
    message: "Enter the estimated cost first: funding is measured against it",
  };

  switch (target) {
    case "in_progress":
      return allocated > 0n
        ? { ok: true, shortfall: null }
        : { ok: false, field: "status", message: "Allocate at least one donation to this project before work starts" };
    case "funded":
      if (estimate === 0n) return noEstimate;
      return allocated >= estimate
        ? { ok: true, shortfall: null }
        : { ok: false, field: "status", message: "The donations allocated to this project do not reach its estimated cost yet" };
    case "completed":
      if (estimate === 0n) return noEstimate;
      if (allocated === 0n) {
        return { ok: false, field: "status", message: "A project with no donations allocated to it cannot be completed" };
      }
      return { ok: true, shortfall: allocated < estimate ? fromCents(estimate - allocated) : null };
    default:
      return { ok: true, shortfall: null };
  }
}
