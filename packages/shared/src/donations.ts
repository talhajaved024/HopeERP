import { z } from "zod";
import {
  changesSomething,
  currencySchema,
  dateSchema,
  expectedRevision,
  idSchema,
  nullableText,
  optionalText,
  paginationQuerySchema,
  positiveMoneySchema,
  type Revisioned,
} from "./common";
import { DEFAULT_CURRENCY, LOOKUP_CODE_PATTERN, PAYMENT_METHOD_PATTERN, PAYMENT_MODES, PAYMENT_STATUSES, type PaymentMode } from "./constants";

/** A payment method code from app.payment_methods; the database rejects unknown codes. */
export const paymentMethodSchema = z.string().trim().regex(PAYMENT_METHOD_PATTERN, "Choose a payment method");
export type PaymentMethod = string;

/** Derived by the database from payments — never accepted from clients. */
export const paymentStatusSchema = z.enum(PAYMENT_STATUSES);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** Issued by POST /donation-proof-uploads. */
export const staffProofKeySchema = z.string().regex(/^quarantine\/proofs\/staff\/[0-9a-f-]{36}$/, "Upload the file again");

// ---------- Payments -------------------------------------------------
export const paymentCreateSchema = z.object({
  method: paymentMethodSchema,
  amount: positiveMoneySchema,
  paymentDate: dateSchema,
  transactionRef: optionalText(120),
  /**
   * Ask before saving a payment that may be recorded already: same donation, amount and date, and no
   * Transaction ID on this one. Answered with 409 `POSSIBLE_DUPLICATE`. Not used inside a donation.
   */
  warnIfDuplicate: z.boolean().optional(),
});
export type PaymentCreate = z.infer<typeof paymentCreateSchema>;
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

/**
 * PATCH /payments/:id: corrects how a payment was recorded (owner's rule, 21 Dec 2026). The amount
 * is never changed: a wrong amount is reversed and recorded again. An `amount` in the request is
 * refused rather than ignored, so nobody believes it was changed.
 */
export const paymentUpdateSchema = z
  .object({
    expectedRevision,
    method: paymentMethodSchema.optional(),
    paymentDate: dateSchema.optional(),
    transactionRef: nullableText(120),
    amount: z.undefined("The amount cannot be changed. Reverse the payment and record it again.").optional(),
  })
  .refine((v) => v.method !== undefined || v.paymentDate !== undefined || v.transactionRef !== undefined, {
    message: "Provide at least one field to update",
  })
  .transform(({ method, paymentDate, transactionRef, expectedRevision: revision }) => ({
    method,
    paymentDate,
    transactionRef,
    ...(revision !== undefined ? { expectedRevision: revision } : {}),
  }));
export type PaymentUpdate = z.infer<typeof paymentUpdateSchema>;
export type PaymentUpdateInput = z.input<typeof paymentUpdateSchema>;

export const paymentReverseSchema = z.object({
  reason: z.string().trim().min(3, "Give a reason for the reversal").max(500),
});
export type PaymentReverse = z.infer<typeof paymentReverseSchema>;

export const paymentListQuerySchema = paginationQuerySchema.extend({
  donationId: z.preprocess(emptyToUndefined, idSchema.optional()),
  method: z.preprocess(emptyToUndefined, paymentMethodSchema.optional()),
  from: z.preprocess(emptyToUndefined, dateSchema.optional()),
  to: z.preprocess(emptyToUndefined, dateSchema.optional()),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

export interface Payment extends Revisioned {
  id: string;
  donationId: string;
  method: PaymentMethod;
  amount: string;
  /** Always the donation's currency. */
  currency: string;
  paymentDate: string;
  transactionRef: string | null;
  isReversed: boolean;
  createdAt: string;
}

/** Row of GET /payments: a payment plus who it was from. */
export interface PaymentListItem extends Payment {
  donorId: string;
  donorName: string;
  donorCode: string;
}

// ---------- Donations ------------------------------------------------
export const donationCreateSchema = z.object({
  donorId: idSchema,
  campaignId: z.preprocess(emptyToUndefined, idSchema.optional()),
  donationDate: dateSchema,
  amount: positiveMoneySchema,
  currency: currencySchema.default(DEFAULT_CURRENCY),
  purpose: optionalText(500),
  // ----- The tracking sheet's columns (migration 0032) -----
  /** Who the donation is given for or on behalf of. */
  beneficiaryName: optionalText(160),
  /** Internal remarks; not printed on receipts. */
  notes: optionalText(1000),
  /** What was agreed: paid in full, or in installments. */
  paymentMode: z.preprocess(emptyToUndefined, z.enum(PAYMENT_MODES).optional()),
  /** Where the donation came from: a code from app.donation_sources. */
  source: z.preprocess(emptyToUndefined, z.string().regex(LOOKUP_CODE_PATTERN, "Choose a source").optional()),
  /** The sheet's free-text code (DN-02, WD-01…). */
  referenceCode: optionalText(40),
  /** The HOPE Club phone number the donation came in through. */
  receivedVia: optionalText(40),
  /**
   * What the donation is for: a project name, then one of its types (codes from `Lookups`; offer
   * `projectTypesFor`). A type is required when the name has types. Remembered on the donation, so
   * it can be attached to a project later.
   */
  projectNameCode: z.preprocess(emptyToUndefined, z.string().regex(LOOKUP_CODE_PATTERN, "Choose a project").optional()),
  projectTypeCode: z.preprocess(emptyToUndefined, z.string().regex(LOOKUP_CODE_PATTERN, "Choose a project type").optional()),
  /**
   * The project record the money goes to; its title and type must be the ones chosen above. The whole donation is allocated to it, in the same
   * transaction (the sheet records one project per donation). Split a donation across projects
   * on the Allocations screen instead.
   */
  projectId: z.preprocess(emptyToUndefined, idSchema.optional()),
  /** Optional first payment, recorded atomically with the donation. */
  payment: paymentCreateSchema.optional(),
  /** The donor's payment proof: the `key` from POST /donation-proof-uploads, after uploading the file. */
  proofKey: staffProofKeySchema.optional(),
  /** Ask before saving when this donor has a donation of the same amount and date: 409 `POSSIBLE_DUPLICATE`. */
  warnIfDuplicate: z.boolean().optional(),
});
export type DonationCreate = z.infer<typeof donationCreateSchema>;
export type DonationCreateInput = z.input<typeof donationCreateSchema>;

/** PATCH: `amount` may not drop below what is already paid or allocated (enforced by the API). */
export const donationUpdateSchema = z
  .object({
    expectedRevision,
    campaignId: idSchema.nullable().optional(),
    donationDate: dateSchema.optional(),
    amount: positiveMoneySchema.optional(),
    purpose: nullableText(500),
    beneficiaryName: nullableText(160),
    notes: nullableText(1000),
    paymentMode: z.enum(PAYMENT_MODES).nullable().optional(),
    source: z.string().regex(LOOKUP_CODE_PATTERN).nullable().optional(),
    referenceCode: nullableText(40),
    receivedVia: nullableText(40),
    /** Null clears both. Checked together with the stored value, as on create. */
    projectNameCode: z.string().regex(LOOKUP_CODE_PATTERN).nullable().optional(),
    projectTypeCode: z.string().regex(LOOKUP_CODE_PATTERN).nullable().optional(),
  })
  .refine(changesSomething, {
    message: "Provide at least one field to update",
  });
export type DonationUpdate = z.infer<typeof donationUpdateSchema>;

export const donationListQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(emptyToUndefined, paymentStatusSchema.optional()),
  from: z.preprocess(emptyToUndefined, dateSchema.optional()),
  to: z.preprocess(emptyToUndefined, dateSchema.optional()),
  donorId: z.preprocess(emptyToUndefined, idSchema.optional()),
  campaignId: z.preprocess(emptyToUndefined, idSchema.optional()),
  /** Exact match on the Record No. */
  recordNo: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().max(9_999_999_999).optional()),
  source: z.preprocess(emptyToUndefined, z.string().regex(LOOKUP_CODE_PATTERN).optional()),
  /** `true` = only donations that still have money not allocated to a project. */
  unallocated: z.preprocess(emptyToUndefined, z.stringbool().optional()),
});
export type DonationListQuery = z.infer<typeof donationListQuerySchema>;

export interface Donation extends Revisioned {
  id: string;
  /** The sheet's Record No: assigned by the database, continuing the sheet's numbering. */
  recordNo: number;
  donorId: string;
  donorName: string;
  donorCode: string;
  campaignId: string | null;
  campaignName: string | null;
  donationDate: string;
  amount: string;
  currency: string;
  amountPaid: string;
  /** amount − amountPaid, computed by the API. */
  amountRemaining: string;
  /** Sum of allocations to projects. */
  amountAllocated: string;
  /** amount − amountAllocated: what can still be allocated to projects. */
  amountUnallocated: string;
  status: PaymentStatus;
  purpose: string | null;
  beneficiaryName: string | null;
  notes: string | null;
  paymentMode: PaymentMode | null;
  /** Code from app.donation_sources, and its current wording. */
  source: string | null;
  sourceLabel: string | null;
  referenceCode: string | null;
  receivedVia: string | null;
  /** The project name and type the donation was given for, and their current wording. */
  projectNameCode: string | null;
  projectNameLabel: string | null;
  projectTypeCode: string | null;
  projectTypeLabel: string | null;
  /** Titles of the projects the donation is allocated to (the sheet's Project column). */
  projects: string[];
  /** "Paid Via" of the latest payment that was not reversed: a code from app.payment_methods. */
  paidVia: string | null;
  /** The number of the receipt issued for it (not voided), if any: the sheet's Receipt Status. */
  receiptNo: string | null;
  /** How many payment proofs it has: more than 0 means the amount opens them. See `donationProofsPath`. */
  proofCount?: number;
  /** Who recorded it (the sheet's Representative). Null when that person is hidden from the reader. */
  recordedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** GET /donations/:id */
export interface DonationDetail extends Donation {
  payments: Payment[];
}

/** Response of POST /donations/:id/payments and POST /payments/:id/reverse. */
export interface PaymentResult {
  payment: Payment;
  /** The donation after the database re-derived amountPaid / status. */
  donation: Donation;
}

// ---------- Campaigns ------------------------------------------------
export const campaignCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    description: optionalText(2000),
    targetAmount: z.preprocess(emptyToUndefined, positiveMoneySchema.optional()),
    currency: currencySchema.default(DEFAULT_CURRENCY),
    startsOn: z.preprocess(emptyToUndefined, dateSchema.optional()),
    endsOn: z.preprocess(emptyToUndefined, dateSchema.optional()),
  })
  .refine((v) => !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn, {
    path: ["endsOn"],
    message: "End date cannot be before the start date",
  });
export type CampaignCreate = z.infer<typeof campaignCreateSchema>;

export const campaignUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    description: nullableText(2000),
    targetAmount: positiveMoneySchema.nullable().optional(),
    startsOn: dateSchema.nullable().optional(),
    endsOn: dateSchema.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Provide at least one field to update",
  });
export type CampaignUpdate = z.infer<typeof campaignUpdateSchema>;

export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  targetAmount: string | null;
  currency: string;
  startsOn: string | null;
  endsOn: string | null;
  createdAt: string;
  updatedAt: string;
}
