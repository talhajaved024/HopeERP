import { POSSIBLE_DUPLICATE, PROBLEM_BASE_URL, RECORD_CHANGED, type Problem, type ProblemFieldError } from "@hope/shared";

/** An error that maps to an RFC 9457 problem response. Anything else becomes a 500. */
export class HttpProblem extends Error {
  readonly status: number;
  readonly slug: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly errors: ProblemFieldError[] | undefined;
  readonly headers: Record<string, string> | undefined;

  constructor(init: {
    status: number;
    slug: string;
    title: string;
    detail?: string;
    errors?: ProblemFieldError[];
    headers?: Record<string, string>;
  }) {
    super(init.detail ?? init.title);
    this.name = "HttpProblem";
    this.status = init.status;
    this.slug = init.slug;
    this.title = init.title;
    this.detail = init.detail;
    this.errors = init.errors;
    this.headers = init.headers;
  }

  toBody(instance: string, requestId: string | undefined): Problem {
    return {
      type: PROBLEM_BASE_URL + this.slug,
      title: this.title,
      status: this.status,
      ...(this.detail ? { detail: this.detail } : {}),
      instance,
      ...(requestId ? { requestId } : {}),
      ...(this.errors ? { errors: this.errors } : {}),
    };
  }
}

export const badRequest = (detail: string) =>
  new HttpProblem({ status: 400, slug: "bad-request", title: "Bad request", detail });

export const unauthorized = (detail = "Authentication is required") =>
  new HttpProblem({ status: 401, slug: "unauthorized", title: "Unauthorized", detail });

export const forbidden = (detail = "You do not have permission to do this") =>
  new HttpProblem({ status: 403, slug: "forbidden", title: "Forbidden", detail });

export const mfaRequired = () =>
  new HttpProblem({
    status: 403,
    slug: "mfa-required",
    title: "Multi-factor authentication required",
    detail: "This action requires a session verified with an authenticator code",
  });

export const notFound = (what = "Resource") =>
  new HttpProblem({ status: 404, slug: "not-found", title: "Not found", detail: `${what} not found` });

export const conflict = (detail: string, errors?: ProblemFieldError[]) =>
  new HttpProblem({ status: 409, slug: "conflict", title: "Conflict", detail, errors });

/** Not an error by itself: the form asks, and can be sent again without `warnIfDuplicate`. */
export const possibleDuplicate = (detail: string) =>
  new HttpProblem({ status: 409, slug: POSSIBLE_DUPLICATE, title: "This may already be recorded", detail });

/**
 * Called with the locked row, before anything is written. `expected` is the revision the user's form
 * was opened with; undefined when the client doesn't check.
 */
export function assertUnchanged(what: string, expected: number | undefined, current: number): void {
  if (expected === undefined || expected === current) return;
  throw new HttpProblem({
    status: 409,
    slug: RECORD_CHANGED,
    title: `This ${what} was changed`,
    detail: `This ${what} was changed after you opened it, so your changes were not saved. Check the latest details, then save again.`,
  });
}

export const validationFailed = (errors: ProblemFieldError[], detail = "The request is invalid") =>
  new HttpProblem({
    status: 422,
    slug: "validation-failed",
    title: "Validation failed",
    detail,
    errors,
  });

export const unprocessable = (
  slug: string,
  title: string,
  detail: string,
  errors?: ProblemFieldError[],
) => new HttpProblem({ status: 422, slug, title, detail, errors });

export const rateLimited = (retryAfterSeconds: number) =>
  new HttpProblem({
    status: 429,
    slug: "rate-limited",
    title: "Too many requests",
    detail: "Too many requests. Try again later.",
    headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))) },
  });

export const internal = () =>
  new HttpProblem({ status: 500, slug: "internal", title: "Internal server error" });

// ---------- PostgreSQL error mapping ---------------------------------

interface PgErrorLike {
  code: string;
  message: string;
  constraint?: string;
}

/** Drizzle wraps driver errors (`cause`); walk the chain to the pg error carrying a SQLSTATE. */
export function findPgError(err: unknown): PgErrorLike | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      const constraint = (current as { constraint?: unknown }).constraint;
      return {
        code,
        message: current.message,
        constraint: typeof constraint === "string" ? constraint : undefined,
      };
    }
    current = current.cause;
  }
  return undefined;
}

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const pg = findPgError(err);
  return pg?.code === "23505" && (constraint === undefined || pg.constraint === constraint);
}

/** Friendly messages for the unique constraints users can actually hit. */
/** Foreign keys onto lookup tables: an unknown code is a validation error on that field. */
const UNKNOWN_CODE: Record<string, ProblemFieldError> = {
  payments_method_fkey: { path: "method", message: "Choose a payment method" },
  users_role_fkey: { path: "role", message: "Choose a role" },
};

const UNIQUE_MESSAGES: Record<string, ProblemFieldError> = {
  donors_email_uq: { path: "email", message: "A donor with this email already exists" },
  donors_email_hash_uq: { path: "email", message: "A donor with this email already exists" },
  donors_phone_hash_uq: { path: "phone", message: "This phone number is already on another donor" },
  vendors_phone_hash_uq: { path: "phone", message: "This phone number is already on another vendor" },
  users_email_key: { path: "email", message: "A user with this email already exists" },
  campaigns_name_key: { path: "name", message: "A campaign with this name already exists" },
  payments_txref_active_uq: {
    path: "transactionRef",
    message: "A payment with this method and transaction reference is already recorded",
  },
  donation_allocations_donation_id_project_id_key: {
    path: "projectId",
    message: "This donation already has an allocation to this project",
  },
  receipts_one_active_per_donation: {
    path: "donationId",
    message: "This donation already has an active receipt",
  },
};

/**
 * Maps database errors per docs/02-backend.md §7:
 * 23505 → 409 conflict, 23514 → 422 (trigger messages pick the slug), 23503 → 409 in-use.
 */
export function problemFromPgError(err: unknown): HttpProblem | undefined {
  const pg = findPgError(err);
  if (!pg) return undefined;

  switch (pg.code) {
    case "23505": {
      const known = pg.constraint ? UNIQUE_MESSAGES[pg.constraint] : undefined;
      return conflict(known?.message ?? "A record with these details already exists", known && [known]);
    }
    case "23514": {
      // Messages raised by our own triggers are safe to show; anything else stays generic.
      if (/^Payments \(.+\) exceed donation amount/.test(pg.message)) {
        return unprocessable("payment-exceeds-donation", "Payment exceeds donation", pg.message, [
          { path: "amount", message: "Payment exceeds donation amount" },
        ]);
      }
      if (/^Allocated .+ exceeds donation amount/.test(pg.message)) {
        return unprocessable(
          "allocation-exceeds-donation",
          "Allocation exceeds donation",
          pg.message,
          [{ path: "amount", message: "Allocation exceeds donation amount" }],
        );
      }
      return unprocessable(
        "constraint-violated",
        "Constraint violated",
        "The request violates a data rule",
      );
    }
    case "23503": {
      // A code that is not in its lookup table (roles and payment methods are data).
      const lookup = pg.constraint ? UNKNOWN_CODE[pg.constraint] : undefined;
      if (lookup) return validationFailed([lookup]);
      return new HttpProblem({
        status: 409,
        slug: "in-use",
        title: "Record in use",
        detail: "The record is referenced by, or refers to, another record",
      });
    }
    case "42501":
      // Raised by a trigger guarding a privilege (only a super admin may grant that role).
      return forbidden();
    default:
      return undefined;
  }
}
