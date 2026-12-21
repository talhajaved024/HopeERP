import { z } from "zod";
import { emailSchema } from "./auth";
import {
  changesSomething,
  expectedRevision,
  nullableText,
  optionalText,
  paginationQuerySchema,
  type Revisioned,
} from "./common";
import { GENDERS, type Gender } from "./constants";
import type { PaymentMethod, PaymentStatus } from "./donations";

/** Mirrors the DB CHECK on donors.phone. */
export const PHONE_REGEX = /^\+?[0-9 ()-]{7,20}$/;

const fullName = z.string().trim().min(2, "Enter the donor's full name").max(160);
/** Every donor added by staff must have a phone number (owner's rule, 2026-12-07). */
const PHONE_REQUIRED = "Enter the donor's phone number";
const requiredPhone = z
  .string({ error: PHONE_REQUIRED })
  .trim()
  .min(1, { error: PHONE_REQUIRED, abort: true })
  .regex(PHONE_REGEX, "Enter a valid phone number");
/** ISO-3166 alpha-2. */
const country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Use a 2-letter country code");

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const gender = z.enum(GENDERS, "Choose a gender");

export const donorCreateSchema = z.object({
  fullName,
  gender: z.preprocess(emptyToUndefined, gender.optional()),
  email: z.preprocess(emptyToUndefined, emailSchema.optional()),
  phone: requiredPhone,
  city: optionalText(120),
  country: z.preprocess(emptyToUndefined, country.optional()),
  notes: optionalText(2000),
});
export type DonorCreate = z.infer<typeof donorCreateSchema>;
export type DonorCreateInput = z.input<typeof donorCreateSchema>;

/**
 * PATCH: every field optional; `null` (or "") clears an optional field. The phone number can be
 * changed but not cleared: `null` or "" is refused, so a donor recorded before the rule gains one
 * at the next edit.
 */
export const donorUpdateSchema = z
  .object({
    expectedRevision,
    fullName: fullName.optional(),
    gender: z.preprocess(emptyToNull, gender.nullable().optional()),
    email: z.preprocess(emptyToNull, emailSchema.nullable().optional()),
    phone: z.preprocess((v) => (v === null ? "" : v), requiredPhone.optional()),
    city: nullableText(120),
    country: z.preprocess(emptyToNull, country.nullable().optional()),
    notes: nullableText(2000),
  })
  .refine(changesSomething, {
    message: "Provide at least one field to update",
  });
export type DonorUpdate = z.infer<typeof donorUpdateSchema>;

export const donorListQuerySchema = paginationQuerySchema.extend({
  search: optionalText(100),
  country: z.preprocess(emptyToUndefined, country.optional()),
  city: optionalText(120),
});
export type DonorListQuery = z.infer<typeof donorListQuerySchema>;

export interface Donor extends Revisioned {
  id: string;
  donorCode: string;
  fullName: string;
  gender: Gender | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  notes: string | null;
  /**
   * The caller added this donor, or sees all records. Only then are email and phone filled in
   * and may the donor be edited or removed; other donors are shared by name and code only.
   */
  mine: boolean;
  createdAt: string;
  updatedAt: string;
}

/** GET /donors/:id/timeline — newest first. */
export type DonorTimelineEvent =
  | {
      type: "donation";
      id: string;
      at: string;
      donationId: string;
      amount: string;
      currency: string;
      status: PaymentStatus;
      purpose: string | null;
    }
  | {
      type: "payment";
      id: string;
      at: string;
      donationId: string;
      amount: string;
      currency: string;
      method: PaymentMethod;
      transactionRef: string | null;
      isReversed: boolean;
    }
  | {
      type: "receipt";
      id: string;
      at: string;
      donationId: string;
      amount: string;
      currency: string;
      receiptNo: string;
      status: "issued" | "emailed" | "voided";
    }
  | {
      type: "allocation";
      id: string;
      at: string;
      donationId: string;
      amount: string;
      currency: string;
      projectId: string;
      projectCode: string;
      projectTitle: string;
    };

export interface DonorTimeline {
  events: DonorTimelineEvent[];
}
