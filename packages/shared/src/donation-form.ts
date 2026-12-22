import { z } from "zod";
import { idSchema, optionalText, paginationQuerySchema } from "./common";
import { PAYMENT_MODES, PROOF_MAX_BYTES, PROOF_MIME_TYPES, SUBMISSION_STATUSES, type Gender, type PaymentMode, type SubmissionStatus } from "./constants";
import { donationCreateSchema, paymentCreateSchema, staffProofKeySchema, type PaymentMethod } from "./donations";
import { donorCreateSchema } from "./donors";
import type { LookupOption, ProjectTypeOption, StatusOption } from "./lookups";

/**
 * The donation form donors fill in themselves, and payment proofs (owner's decisions, 22 Dec 2026):
 *  - every staff member has one link (`/give/<token>`); what comes in through it belongs to them;
 *  - a sent form waits as a submission until staff accept it (donor, donation and payment are recorded
 *    together) or reject it (nothing is recorded);
 *  - the phone number comes first. A registered donor is greeted by a partly hidden name and gives no
 *    details again;
 *  - the payment proof (image or PDF) is required here and optional when staff record a donation.
 */

// ---------- Payment proofs -------------------------------------------
/** Answered with `ImagePresigned`: PUT the file to `uploadUrl` within 5 minutes, then send `key`. */
export const proofPresignSchema = z.object({
  mimeType: z.enum(PROOF_MIME_TYPES, "Use a JPEG, PNG or WebP image, or a PDF"),
  bytes: z.number().int().min(1).max(PROOF_MAX_BYTES, "The file must be at most 10 MB"),
});
export type ProofPresign = z.infer<typeof proofPresignSchema>;

/** POST /donations/:id/proofs */
export const proofAttachSchema = z.object({ key: staffProofKeySchema });
export type ProofAttach = z.infer<typeof proofAttachSchema>;
export const proofParamsSchema = z.object({ id: idSchema, proofId: idSchema });
export type ProofParams = z.infer<typeof proofParamsSchema>;

export type ProofKind = "image" | "pdf";
export interface DonationProof {
  id: string;
  kind: ProofKind;
  /** The donor sent it with the form; otherwise staff attached it. */
  sentByDonor: boolean;
  createdAt: string;
}
/** GET /donations/:id/proofs, oldest first. */
export interface DonationProofList {
  data: DonationProof[];
}

/** API paths. The file paths answer the file itself (WebP or PDF, shown inline): use them as `/bff` + path in <img> or <iframe>. */
export const donationProofsPath = (donationId: string) => `/donations/${donationId}/proofs`;
export const donationProofFilePath = (donationId: string, proofId: string) => `/donations/${donationId}/proofs/${proofId}/file`;
export const submissionProofFilePath = (submissionId: string) => `/donation-submissions/${submissionId}/proof/file`;

// ---------- The public form ------------------------------------------
const token = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "This link is not complete");
const phone = donorCreateSchema.shape.phone;

/** POST /donation-form/open */
export const formOpenSchema = z.object({ token });
export type FormOpen = z.infer<typeof formOpenSchema>;
/** Everything the form's lists offer. Types: `projectTypesFor(form, projectLabel)`. */
export interface DonationForm {
  projectNames: LookupOption[];
  projectTypes: ProjectTypeOption[];
  paymentMethods: LookupOption[];
  genders: StatusOption[];
  paymentModes: StatusOption[];
}

/** POST /donation-form/phone */
export const formPhoneSchema = z.object({ token, phone });
export type FormPhone = z.infer<typeof formPhoneSchema>;
export interface FormPhoneResult {
  registered: boolean;
  /** "Ahmed K.": never the full name. Null when not registered, or when old records share the number. */
  greetingName: string | null;
}

/** POST /donation-form/proof-uploads */
export const formProofPresignSchema = proofPresignSchema.extend({ token });
export type FormProofPresign = z.infer<typeof formProofPresignSchema>;

export const formDonorSchema = donorCreateSchema.pick({ fullName: true, gender: true, email: true, city: true, country: true });

/** POST /donation-form/submissions, with an Idempotency-Key (one per opened form). */
export const formSubmitSchema = donationCreateSchema
  .pick({ amount: true, currency: true, purpose: true, beneficiaryName: true, projectNameCode: true, projectTypeCode: true })
  .extend({
    token,
    phone,
    /** Required (422 on `donor.fullName`) when the phone number is not registered. */
    donor: formDonorSchema.optional(),
    /** full: `payment.amount` equals `amount`; installment: it is smaller. */
    paymentMode: z.enum(PAYMENT_MODES, "Choose how you are paying"),
    payment: paymentCreateSchema.omit({ warnIfDuplicate: true }),
    proofKey: z
      .string({ error: "Add your payment receipt" })
      .regex(/^quarantine\/proofs\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, "Upload the file again"),
  });
export type FormSubmit = z.infer<typeof formSubmitSchema>;
export type FormSubmitInput = z.input<typeof formSubmitSchema>;
/** 201, or 200 when the same form was sent again. */
export interface FormSubmitted {
  received: true;
}

// ---------- Staff: their link ----------------------------------------
/** GET and POST /donation-form-link (POST replaces the old link), POST /donation-form-link/close. */
export interface DonationFormLink {
  /** Null: no link, or switched off. */
  link: { url: string; createdAt: string } | null;
}

// ---------- Staff: submissions ---------------------------------------
export const submissionListQuerySchema = paginationQuerySchema.extend({
  status: z.enum([...SUBMISSION_STATUSES, "all"]).default("pending"),
});
export type SubmissionListQuery = z.infer<typeof submissionListQuerySchema>;

/** A registered donor this submission may belong to. */
export interface SubmissionMatch {
  donorId: string;
  donorCode: string;
  fullName: string;
  by: "phone" | "email";
}

export interface DonationSubmission {
  id: string;
  /** Labels: status kind `submission_status`. */
  status: SubmissionStatus;
  createdAt: string;
  /** As the donor typed it. `fullName` is null when the number was already registered. */
  donor: {
    fullName: string | null;
    gender: Gender | null;
    phone: string;
    email: string | null;
    city: string | null;
    country: string | null;
  };
  /**
   * While pending, checked now. None: accepting adds a new donor. One by phone: accepting uses that
   * donor. Several by phone, or one by email only: staff choose (see `submissionAcceptSchema`).
   */
  matches: SubmissionMatch[];
  amount: string;
  currency: string;
  purpose: string | null;
  beneficiaryName: string | null;
  projectNameCode: string | null;
  projectNameLabel: string | null;
  projectTypeCode: string | null;
  projectTypeLabel: string | null;
  paymentMode: PaymentMode;
  payment: { method: PaymentMethod; amount: string; paymentDate: string; transactionRef: string | null };
  proofKind: ProofKind;
  /** Whose link it came through: the donor and donation will belong to them. Null when hidden from the reader. */
  representative: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  /** What accepting it recorded. */
  recorded: { donationId: string; recordNo: number; donorId: string; donorCode: string; donorName: string } | null;
}

/** POST /donation-submissions/:id/accept. Answers the accepted submission. */
export const submissionAcceptSchema = z.object({
  /** One of `matches`. Needed when `DONOR_CHOICE_NEEDED` is answered. */
  donorId: idSchema.optional(),
  /** The email address belongs to another donor who is not this person: add the new donor without it. */
  withoutEmail: z.boolean().optional(),
  /** Ask (409 `POSSIBLE_DUPLICATE`) when the donor has a donation of the same amount and date. */
  warnIfDuplicate: z.boolean().optional(),
});
export type SubmissionAccept = z.infer<typeof submissionAcceptSchema>;

/** POST /donation-submissions/:id/reject */
export const submissionRejectSchema = z.object({ note: optionalText(500) });
export type SubmissionReject = z.infer<typeof submissionRejectSchema>;
