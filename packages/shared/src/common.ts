import { z } from "zod";

/** UUID path/body identifier. */
export const idSchema = z.uuid();
export const idParamsSchema = z.object({ id: idSchema });

/**
 * Money travels as a decimal string ("150000.00") end-to-end — never a JS float.
 * Matches numeric(14,2): up to 12 integer digits, at most 2 decimals.
 */
export const MONEY_REGEX = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;

export const moneySchema = z
  .string()
  .trim()
  .regex(MONEY_REGEX, "Enter an amount like 1500 or 1500.50");

/** Money that must be strictly greater than zero. */
export const positiveMoneySchema = moneySchema.refine((v) => /[1-9]/.test(v), {
  message: "Amount must be greater than zero",
});

/** ISO-4217 code, upper-case. */
export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code");

/** Calendar date, `YYYY-MM-DD`. */
export const dateSchema = z.iso.date();

/** Trimmed text where an empty string means "not provided". */
export function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? undefined : v))
    .optional();
}

/** Like optionalText, but `null` (or "") explicitly clears the stored value on PATCH. */
export function nullableText(max: number) {
  return z
    .union([z.string().trim().max(max), z.null()])
    .transform((v) => (v === "" ? null : v))
    .optional();
}

export const paginationQuerySchema = z.object({
  // 20 rows is a data grid's page; callers that need more in one go (audit, pick-lists) ask for up to 100.
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(512).optional(),
});

export interface Paginated<T> {
  data: T[];
  nextCursor: string | null;
}

/** RFC 9457 problem document returned by the API for every error. */
export interface ProblemFieldError {
  path: string;
  message: string;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  requestId?: string;
  errors?: ProblemFieldError[];
}
