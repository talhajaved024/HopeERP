import { z } from "zod";
import { emailSchema, newPasswordSchema } from "./auth";
import { idSchema, nullableText, optionalText } from "./common";
import {
  DONOR_ACCESS_CODE_ALPHABET,
  DONOR_ACCESS_CODE_LENGTH,
  IMAGE_MAX_BYTES,
  IMAGE_MIME_TYPES,
  MEDIA_CAPTION_MAX,
  PASSWORD_MAX_LENGTH,
  VIDEO_MAX_BYTES,
  VIDEO_MIME_TYPES,
  type ProjectStatus,
} from "./constants";
import type { PaymentStatus } from "./donations";
import { PHONE_REGEX } from "./donors";
import type { LookupTone } from "./lookups";
import type { ImageStage } from "./projects";
import type { ReceiptStatus } from "./receipts";

// ---------- Donor accounts (the donor's own sign-in) -------------------

/** POST /donor-portal/auth/register */
export const donorRegisterSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name").max(160),
  email: emailSchema,
  password: newPasswordSchema,
});
export type DonorRegister = z.infer<typeof donorRegisterSchema>;

/**
 * A Donor ID in its stored form: "DN-000123", "dn-123", "DN000123" and "dn 123" → "DN-000123".
 * Null when the text is not a Donor ID.
 */
export function canonicalDonorCode(value: string): string | null {
  const match = /^DN[\s-]?0*(\d{1,9})$/i.exec(value.trim());
  if (!match?.[1] || /^0+$/.test(match[1])) return null;
  return "DN-" + match[1].padStart(6, "0");
}

const donorCodeSchema = z
  .string({ error: "Enter your Donor ID" })
  .trim()
  .min(1, { error: "Enter your Donor ID", abort: true })
  .transform((value, ctx) => {
    const code = canonicalDonorCode(value);
    if (!code) {
      ctx.addIssue({ code: "custom", message: "Enter your Donor ID, for example DN-000123" });
      return z.NEVER;
    }
    return code;
  });

/**
 * POST /donor-portal/auth/login. A donor signs in with their email address or their Donor ID
 * (accounts set up from a staff code have no email). `email` is still accepted for older clients.
 */
export const donorLoginSchema = z.preprocess(
  (value) =>
    value && typeof value === "object" && !("identifier" in value) && "email" in value
      ? { ...(value as Record<string, unknown>), identifier: (value as { email: unknown }).email }
      : value,
  z.object({
    identifier: z
      .string({ error: "Enter your email address or Donor ID" })
      .trim()
      .min(1, { error: "Enter your email address or Donor ID", abort: true })
      .max(254)
      .refine((v) => (v.includes("@") ? emailSchema.safeParse(v).success : canonicalDonorCode(v) !== null), {
        message: "Enter your email address, or your Donor ID (for example DN-000123)",
      }),
    password: z.string().min(1, "Enter your password").max(PASSWORD_MAX_LENGTH),
  }),
);
export type DonorLogin = z.infer<typeof donorLoginSchema>;

// ---------- Portal access given by staff (Donor ID + one-time setup code) ------

const ACCESS_CODE_PATTERN = new RegExp("^[" + DONOR_ACCESS_CODE_ALPHABET + "]{" + DONOR_ACCESS_CODE_LENGTH + "}$");

/** "abcd-efgh", "ABCD EFGH" → "ABCDEFGH". */
export const normaliseAccessCode = (value: string): string => value.replace(/[\s-]/g, "").toUpperCase();

/** "ABCDEFGH" → "ABCD-EFGH", the way staff read it out. */
export const formatAccessCode = (code: string): string => code.slice(0, 4) + "-" + code.slice(4);

export const accessCodeSchema = z
  .string({ error: "Enter the setup code HOPE Club gave you" })
  .transform(normaliseAccessCode)
  .pipe(z.string().regex(ACCESS_CODE_PATTERN, "Enter the 8-character setup code, for example ABCD-EFGH"));

/**
 * POST /donor-portal/auth/setup/check — are this Donor ID and setup code right? Read-only: the code
 * is not used up, but every wrong code counts towards its 5 tries. 200 `DonorSetupCheckResult`;
 * one 422 for an unknown Donor ID, a wrong, used, cancelled or expired code.
 */
export const donorSetupCheckSchema = z.object({ donorCode: donorCodeSchema, code: accessCodeSchema });
export type DonorSetupCheck = z.infer<typeof donorSetupCheckSchema>;
export interface DonorSetupCheckResult {
  /** The donor's name on the record, to greet them before they choose a password. */
  fullName: string;
  expiresAt: string;
}

/** POST /donor-portal/auth/setup — chooses the password and signs the donor in. */
export const donorSetupSchema = donorSetupCheckSchema
  .extend({ password: newPasswordSchema, confirmPassword: z.string().max(PASSWORD_MAX_LENGTH) })
  .refine((v) => v.password === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "The two passwords are not the same",
  });
export type DonorSetup = z.infer<typeof donorSetupSchema>;

// ---------- The phone number every donor record needs ----------------------

const PHONE_REQUIRED = "Enter your phone number";

/**
 * POST /donor-portal/me/phone — the first thing a signed-up donor is asked (owner's rule,
 * 16 Dec 2026). The number is how the account finds the donor's record and its history.
 */
export const donorPhoneSchema = z.object({
  phone: z
    .string({ error: PHONE_REQUIRED })
    .trim()
    .min(1, { error: PHONE_REQUIRED, abort: true })
    .regex(PHONE_REGEX, "Enter a valid phone number, for example 0300 1234567"),
});
export type DonorPhone = z.infer<typeof donorPhoneSchema>;

/** A link token from an email (confirm address, reset password). */
const linkToken = z.string().min(20).max(256);

export const donorTokenSchema = z.object({ token: linkToken });
export type DonorToken = z.infer<typeof donorTokenSchema>;

/**
 * POST /donor-portal/auth/verify-email. The link proves the address; the password proves the
 * person following it is the one who registered. Without it, someone could register a stranger's
 * address with their own password and wait for the stranger to click the link.
 */
export const donorVerifySchema = z.object({ token: linkToken, password: z.string().min(1).max(PASSWORD_MAX_LENGTH) });
export type DonorVerify = z.infer<typeof donorVerifySchema>;

/**
 * POST /donor-portal/auth/check-link — is an emailed link still usable? Read-only: it does not use
 * the link up. 200 `{ expiresAt }` while it is; the same 422 for unknown, used and expired links.
 */
export const donorLinkCheckSchema = z.object({ token: linkToken, purpose: z.enum(["verify", "reset"]) });
export type DonorLinkCheck = z.infer<typeof donorLinkCheckSchema>;
export interface DonorLinkStatus {
  expiresAt: string;
}

export const donorEmailSchema = z.object({ email: emailSchema });
export type DonorEmail = z.infer<typeof donorEmailSchema>;

export const donorResetPasswordSchema = z.object({ token: linkToken, password: newPasswordSchema });
export type DonorResetPassword = z.infer<typeof donorResetPasswordSchema>;

/** GET /donor-portal/auth/google/callback — what Google sends back. */
export const googleCallbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(512).optional(),
  error: z.string().max(200).optional(),
});
export type GoogleCallbackQuery = z.infer<typeof googleCallbackQuerySchema>;

/** GET /donor-portal/auth/config — which ways of signing in are switched on. */
export interface DonorAuthConfig {
  google: boolean;
}

/**
 * Where a signed-in donor account stands:
 *  - `active`: linked to its donor record, which has a phone number. Everything is available.
 *  - `needs_phone`: the portal must ask for the phone number before anything else. Either the
 *    account has no donor record yet, or its record has no phone number.
 *  - `pending_confirmation`: the number is on a record HOPE Club staff added; staff confirm the
 *    link before that record's history is shown.
 */
export type DonorAccountState = "active" | "needs_phone" | "pending_confirmation";

/** The latest link request of the account, while it matters to the donor. */
export interface DonorLinkRequestState {
  status: "pending" | "rejected";
  createdAt: string;
  decidedAt: string | null;
  /** Staff's note on a rejection, when they gave one. */
  note: string | null;
}

/** The signed-in donor. */
export interface DonorSession {
  accountId: string;
  state: DonorAccountState;
  /** Null until the account is linked to a donor record. */
  donorId: string | null;
  donorCode: string | null;
  fullName: string;
  /** Null for an account set up from a staff code (it signs in with the Donor ID). */
  email: string | null;
  /** False for an account that only signs in with Google. */
  hasPassword: boolean;
  google: boolean;
  /** Set while a link request is waiting, or after the last one was rejected. */
  linkRequest: DonorLinkRequestState | null;
}

// ---------- What a donor sees ------------------------------------------

/**
 * A status as the donor reads it. The donor area has no access to the staff lookups, so the
 * wording and tone (from app.status_labels) travel with each record.
 */
export interface DonorStatusLabel {
  label: string;
  tone: LookupTone;
}

/** A project one of the donor's donations is allocated to. Never other donors, never budgets. */
export interface DonorProject {
  id: string;
  projectCode: string;
  title: string;
  projectType: string | null;
  deploymentArea: string | null;
  status: ProjectStatus;
  statusLabel: DonorStatusLabel;
  progressPct: number;
  startDate: string | null;
  completionDate: string | null;
  /** How much of this donation went to the project. */
  amount: string;
  currency: string;
}

/** The fixed steps of a donation, in order (labels from app.status_labels, kind `donor_journey_step`). */
export const DONOR_JOURNEY_STEPS = ["recorded", "paid", "allocated", "in_progress", "completed"] as const;
export type DonorJourneyStepKey = (typeof DONOR_JOURNEY_STEPS)[number];

/**
 * One step of the tracker. `reachedAt` is null until the step is reached:
 *  - `recorded`: the donation date.
 *  - `paid`: the first payment (the donation may still be partly paid: see `status`).
 *  - `allocated`: the first time part of it was assigned to a project.
 *  - `in_progress`: the first time a project it funds was in progress or completed (never
 *    earlier than the allocation).
 *  - `completed`: when every project it funds is completed.
 */
export interface DonorJourneyStep {
  key: DonorJourneyStepKey;
  label: string;
  reachedAt: string | null;
}

/** An entry of the donation's history, oldest first. Reversed payments and voided receipts are left out. */
export type DonorJourneyEvent =
  | { type: "donation_recorded"; at: string; amount: string; currency: string }
  | { type: "payment_received"; at: string; amount: string; currency: string; paidVia: string | null }
  | { type: "receipt_issued"; at: string; receiptNo: string }
  | { type: "allocated"; at: string; projectId: string; projectTitle: string; amount: string; currency: string }
  | {
      type: "project_status";
      at: string;
      projectId: string;
      projectTitle: string;
      status: ProjectStatus;
      statusLabel: DonorStatusLabel;
    }
  | {
      /** Photos or videos added on one day: shared for this donation (`projectId` null) or of a funded project. */
      type: "media_added";
      at: string;
      projectId: string | null;
      projectTitle: string | null;
      stage: ImageStage | null;
      stageLabel: string | null;
      photos: number;
      videos: number;
    }
  | { type: "completion_report"; at: string; projectId: string; projectTitle: string; reportNo: string };

export interface DonorJourney {
  steps: DonorJourneyStep[];
  events: DonorJourneyEvent[];
}

/** A completed project's report, in the donors' version (no other donors' names). */
export interface DonorCompletionReport {
  projectId: string;
  projectTitle: string;
  reportNo: string;
  generatedAt: string;
}

export interface DonorDonation {
  id: string;
  donationDate: string;
  amount: string;
  amountPaid: string;
  amountRemaining: string;
  currency: string;
  status: PaymentStatus;
  statusLabel: DonorStatusLabel;
  purpose: string | null;
  campaignName: string | null;
  projects: DonorProject[];
  /** Photos and videos available for this donation (its own and its projects'). */
  mediaCount: number;
  /** A small picture to show on the card, when there is one. */
  coverUrl: string | null;
  /** The last step reached, for the card. */
  currentStep: DonorJourneyStep;
}

export type MediaKind = "image" | "video";

/** A photo or video shown to the donor. URLs are short-lived signed links. */
export interface DonorMediaItem {
  id: string;
  kind: MediaKind;
  caption: string | null;
  /** Where it comes from: shared for this donation, or a photo of a funded project. */
  source: "donation" | "project";
  /** Set for project photos. */
  projectId: string | null;
  projectTitle: string | null;
  stage: ImageStage | null;
  /** "Before", "During", "After" for project photos. */
  stageLabel: string | null;
  widthPx: number | null;
  heightPx: number | null;
  /** Images: a 400 px preview. Videos: null. */
  thumbUrl: string | null;
  /** Images: the 1200 px version. Videos: the file itself. */
  url: string;
  mimeType: string;
  createdAt: string;
}

export interface DonorReceipt {
  id: string;
  receiptNo: string;
  issuedOn: string;
  amount: string;
  currency: string;
  status: Exclude<ReceiptStatus, "voided">;
  pdfReady: boolean;
}

export interface DonorDonationDetail extends DonorDonation {
  media: DonorMediaItem[];
  receipts: DonorReceipt[];
  journey: DonorJourney;
  /**
   * Reports of completed projects this donation funds, ready to download from
   * GET /donor-portal/projects/:projectId/completion-report.
   */
  completionReports: DonorCompletionReport[];
}

// ---------- Staff: photos and videos attached to a donation ------------

const MEDIA_MIME_TYPES = [...IMAGE_MIME_TYPES, ...VIDEO_MIME_TYPES] as const;
export type MediaMimeType = (typeof MEDIA_MIME_TYPES)[number];

export function isVideoMime(mimeType: string): boolean {
  return (VIDEO_MIME_TYPES as readonly string[]).includes(mimeType);
}

/** POST /donations/:id/media/presign */
export const mediaPresignSchema = z
  .object({
    mimeType: z.enum(MEDIA_MIME_TYPES, "Use a JPEG, PNG or WebP image, or an MP4 or WebM video"),
    bytes: z.number().int().min(1),
  })
  .superRefine((value, ctx) => {
    const video = isVideoMime(value.mimeType);
    if (value.bytes > (video ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES)) {
      ctx.addIssue({
        code: "custom",
        path: ["bytes"],
        message: video ? "Videos can be at most 100 MB" : "Images can be at most 10 MB",
      });
    }
  });
export type MediaPresign = z.infer<typeof mediaPresignSchema>;

/** POST /donations/:id/media/confirm */
export const mediaConfirmSchema = z.object({
  key: z.string().min(10).max(300),
  caption: optionalText(MEDIA_CAPTION_MAX),
});
export type MediaConfirm = z.infer<typeof mediaConfirmSchema>;

/** PATCH /donations/:id/media/:mediaId */
export const mediaUpdateSchema = z
  .object({
    caption: nullableText(MEDIA_CAPTION_MAX),
    sortOrder: z.number().int().min(0).max(30_000).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Provide at least one field to update",
  });
export type MediaUpdate = z.infer<typeof mediaUpdateSchema>;

/** `:id` is the donation, `:mediaId` the photo or video. */
export const mediaParamsSchema = z.object({ id: idSchema, mediaId: idSchema });

/** A photo or video as staff see it on the donation's page. */
export interface DonationMedia {
  id: string;
  donationId: string;
  kind: MediaKind;
  mimeType: string;
  bytes: number;
  caption: string | null;
  sortOrder: number;
  widthPx: number | null;
  heightPx: number | null;
  thumbUrl: string | null;
  url: string;
  createdAt: string;
}

/** GET /donations/:id/media — also whether the donor can see them yet. */
export interface DonationMediaList {
  data: DonationMedia[];
  /** The donor of this donation has a portal account. */
  donorHasAccount: boolean;
}
