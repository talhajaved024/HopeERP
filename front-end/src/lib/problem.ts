import type { Problem } from "@hope/shared";
import { PROBLEM_BASE_URL } from "@hope/shared";

export type ProblemSlug =
  | "validation-failed"
  | "conflict"
  | "in-use"
  | "payment-exceeds-donation"
  | "allocation-exceeds-donation"
  | "constraint-violated"
  | "unauthorized"
  | "forbidden"
  | "mfa-required"
  | "rate-limited"
  | "not-found"
  | "internal"
  | "bad-gateway"
  | "network"
  | (string & {});

/** Error thrown by both API clients; carries the RFC 9457 problem document. */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem;
  /** Seconds from the `Retry-After` header, when the API sent one. */
  readonly retryAfter: number | null;

  constructor(problem: Problem, retryAfter: number | null = null) {
    super(problem.detail ?? problem.title);
    this.name = "ApiError";
    this.status = problem.status;
    this.problem = problem;
    this.retryAfter = retryAfter;
  }

  get slug(): ProblemSlug {
    return problemSlug(this.problem);
  }
}

export function problemSlug(problem: Pick<Problem, "type">): ProblemSlug {
  const type = problem.type ?? "";
  const tail = type.startsWith(PROBLEM_BASE_URL) ? type.slice(PROBLEM_BASE_URL.length) : type;
  return tail.split(/[/#]/).filter(Boolean).pop() ?? "internal";
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const FALLBACK_TITLES: Record<number, string> = {
  400: "Bad request",
  401: "Not signed in",
  403: "Not allowed",
  404: "Not found",
  409: "Conflict",
  413: "Request too large",
  422: "Validation failed",
  429: "Too many requests",
  502: "Service unavailable",
  503: "Service unavailable",
};

/** Normalises any error body into a Problem (the API always sends one, proxies may not). */
export function toProblem(status: number, body: unknown): Problem {
  if (isRecord(body) && typeof body.title === "string") {
    const errors = Array.isArray(body.errors)
      ? body.errors.flatMap((e) =>
          isRecord(e) && typeof e.path === "string" && typeof e.message === "string"
            ? [{ path: e.path, message: e.message }]
            : [],
        )
      : undefined;
    return {
      type: typeof body.type === "string" ? body.type : "about:blank",
      title: body.title,
      status: typeof body.status === "number" ? body.status : status,
      detail: typeof body.detail === "string" ? body.detail : undefined,
      instance: typeof body.instance === "string" ? body.instance : undefined,
      requestId: typeof body.requestId === "string" ? body.requestId : undefined,
      errors,
    };
  }
  return {
    type: "about:blank",
    title: FALLBACK_TITLES[status] ?? (status >= 500 ? "Something went wrong" : "Request failed"),
    status,
  };
}

export function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

export async function readErrorResponse(response: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    const text = await response.text();
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    body = null;
  }
  return new ApiError(toProblem(response.status, body), parseRetryAfter(response.headers.get("retry-after")));
}

export function networkProblem(): Problem {
  return {
    type: `${PROBLEM_BASE_URL}network`,
    title: "Can't reach the server",
    status: 0,
    detail: "Check your connection and try again.",
  };
}
