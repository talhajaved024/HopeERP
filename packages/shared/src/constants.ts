/**
 * Plain values with NO dependency on the validation library.
 *
 * The portal's shell and list screens only need these (header names, role → permission map,
 * status lists…). Keeping them in a module of their own means a page that shows no form does
 * not download the validation library and every schema with it — see the performance budget
 * in docs/01-frontend.md §1. The schemas in the sibling modules import from here.
 */

// ---------- Session & transport --------------------------------------
export const COOKIE_ACCESS = "__Host-hope_at";
export const COOKIE_REFRESH = "__Host-hope_rt";
export const COOKIE_CSRF = "__Host-hope_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const IDEMPOTENCY_HEADER = "idempotency-key";
/**
 * 409 on POST /donations and POST /donations/:id/payments sent with `warnIfDuplicate: true`: a record
 * with the same details exists. Nothing was saved. `detail` says which one; to save anyway, send the
 * same form again (same Idempotency-Key) without `warnIfDuplicate`.
 */
export const POSSIBLE_DUPLICATE = "possible-duplicate";
/** 409 on a PATCH sent with `expectedRevision`: the record was changed after it was opened. Nothing was saved. */
export const RECORD_CHANGED = "record-changed";
export const PROBLEM_BASE_URL = "https://api.hopeclub.org/problems/";

// Donor portal sessions: separate cookies, so a donor session is never a staff session.
export const COOKIE_DONOR_ACCESS = "__Host-hope_dat";
export const COOKIE_DONOR_REFRESH = "__Host-hope_drt";
export const COOKIE_DONOR_CSRF = "__Host-hope_dcsrf";
/** API path prefix (under /v1) of everything a donor can reach. */
export const DONOR_API_PREFIX = "/donor-portal";
// Vendor portal sessions (migration 0067): their own cookies too.
export const COOKIE_VENDOR_ACCESS = "__Host-hope_vat";
export const COOKIE_VENDOR_REFRESH = "__Host-hope_vrt";
export const COOKIE_VENDOR_CSRF = "__Host-hope_vcsrf";
/** API path prefix (under /v1) of everything a vendor can reach. */
export const VENDOR_API_PREFIX = "/vendor-portal";
/** How long the "confirm your email address" link of a new donor account works. */
export const DONOR_VERIFY_TTL_HOURS = 24;

/**
 * Portal setup codes that staff give a donor (owner's rules, 16 Dec 2026): the donor types their
 * Donor ID and the code, then chooses a password. A code works once, for 7 days, and stops after
 * 5 wrong tries; issuing a new code cancels the previous one.
 */
export const DONOR_ACCESS_CODE_TTL_DAYS = 7;
export const DONOR_ACCESS_CODE_MAX_ATTEMPTS = 5;
/** 8 characters without look-alikes (no 0/O, 1/I), shown as XXXX-XXXX. */
export const DONOR_ACCESS_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const DONOR_ACCESS_CODE_LENGTH = 8;

/** How long an emailed password-reset link works (it also works only once). */
export const PASSWORD_RESET_TTL_MINUTES = 5;

/** An authenticator shows a new code every this many seconds (RFC 6238 default). */
export const TOTP_STEP_SECONDS = 30;
/**
 * Clock difference allowed between the API and a phone when a two-step code is checked: a code
 * still works for this long after the authenticator replaced it, and the next code is accepted
 * this long before it appears. Lower is stricter, but refuses phones whose clock is off by more.
 */
export const TOTP_TOLERANCE_SECONDS = 15;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// ---------- Roles & permissions --------------------------------------
/**
 * Roles are data (table app.roles, served by GET /v1/lookups): their codes, labels, which ones
 * need two-step verification and which permissions they hold all live in the database. A role
 * code is just a string here.
 */
export type UserRole = string;
export const ROLE_CODE_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
/**
 * The role a staff member works with while appointed as Assistant Manager (AdminUser.assistantSince).
 * It is never an account's own role, so it can't be chosen for a user.
 */
export const ASSISTANT_MANAGER_ROLE = "assistant_manager";

/**
 * Permission codes are code, not data: each one guards specific API routes. The database
 * (app.permissions) must contain every one of them; the API checks this at start-up.
 */
export const PERMISSIONS = [
  "donors:read",
  "donors:write",
  "donations:write",
  "payments:write",
  "payments:reverse",
  "projects:read",
  "projects:write",
  "allocations:write",
  /** Lower an existing allocation, which takes money away from a project. */
  "allocations:reduce",
  "receipts:issue",
  "receipts:void",
  "reports:generate",
  "exports:run",
  /** Staff accounts, and appointing Assistant Managers. */
  "users:manage",
  /** Lookups, project serials and the spreadsheet import. */
  "settings:manage",
  "audit:read",
  "security:manage",
  "announcements:manage",
  "roles:manage",
  /** Remove a donor, beneficiary, photo or video. Needed as well as the record's write permission. */
  "records:remove",
  "vendors:manage",
  /** Approve or reject project photos, videos and vendors' families before anyone else sees them. */
  "media:review",
  /** Send a project's photos, videos and completion report to its donors on WhatsApp. */
  "projects:message",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// ---------- Announcements to donors ----------------------------------
export const ANNOUNCEMENT_TITLE_MIN = 3;
export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 4000;
/** Calendar dates of the club ("show until") are taken in this zone. */
export const ORG_TIME_ZONE = "Asia/Karachi";
// ---------- Money, donations, payments -------------------------------
export const DEFAULT_CURRENCY = "PKR";

/** Payment methods are data (table app.payment_methods, served by GET /v1/lookups). */
export const PAYMENT_METHOD_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

/** Derived by the database from payments — never accepted from clients. */
export const PAYMENT_STATUSES = ["pending", "partially_paid", "paid", "refunded", "failed"] as const;

/** What was agreed when a donation was recorded (labels: status_labels kind `payment_mode`). */
export const PAYMENT_MODES = ["full", "installment"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

/** A donor's gender as the tracking sheet records it (labels: status_labels kind `gender`). */
export const GENDERS = ["female", "male"] as const;
export type Gender = (typeof GENDERS)[number];

/** A lookup entry's short name (project names, project types, sources, payment methods). */
export const LOOKUP_CODE_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

// ---------- Projects & images ----------------------------------------
export const PROJECT_STATUSES = ["planned", "funded", "in_progress", "completed", "cancelled"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Projects in these states cannot receive new allocations (docs/02-backend.md §6). */
export const CLOSED_PROJECT_STATUSES: readonly ProjectStatus[] = ["completed", "cancelled"];

export function isProjectClosed(status: ProjectStatus): boolean {
  return CLOSED_PROJECT_STATUSES.includes(status);
}

export const IMAGE_STAGES = ["before", "during", "after"] as const;
export const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
/** Longest edge the browser resizes to before uploading; also the largest stored variant. */
export const IMAGE_MAX_EDGE = 2560;
/** Videos shared with a donor are stored as uploaded: MP4 or WebM, at most 100 MB. */
export const VIDEO_MIME_TYPES = ["video/mp4", "video/webm"] as const;
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const MEDIA_CAPTION_MAX = 500;
/**
 * Videos of a project's work, as phones record them (iPhones: QuickTime). The server converts every
 * one to a smaller MP4, so what is stored and sent is not the file that was uploaded.
 */
export const PROJECT_VIDEO_MIME_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
export const PROJECT_VIDEO_MAX_BYTES = 300 * 1024 * 1024;
export const PROJECT_VIDEO_MAX_SECONDS = 15 * 60;
/** WhatsApp takes videos up to 16 MB and photos up to 5 MB. */
export const WHATSAPP_VIDEO_MAX_BYTES = 16_000_000;
/** Photos and videos sent for review, and families: see `project-uploads.ts`. */
export const REVIEW_STATUSES = ["processing", "pending", "approved", "rejected", "failed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
/** One donor's message of a project send: see `project-messages.ts`. */
export const MESSAGE_STATUSES = ["waiting", "sending", "sent", "partial", "unconfirmed", "failed", "cancelled"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
/** Rejected photos, videos and families are deleted after this many days, like donation submissions. */
export const REVIEW_RETENTION_DAYS = 90;
/** Profile pictures: uploads must be smaller than this; the stored square size. */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_SIZE = 256;

// ---------- Donation form and payment proofs --------------------------
/** Portal page of the public donation form: `/give/<token>`. */
export const DONATION_FORM_PATH = "/give";
/** API path (under /v1) of the four public calls of that page. */
export const DONATION_FORM_API = "/donation-form";
/** 404 of those calls: the link was switched off or replaced, or never existed. */
export const DONATION_FORM_CLOSED = "donation-form-closed";
/** 409 on accepting a submission that fits several donors: send `donorId` (or `withoutEmail`). */
export const DONOR_CHOICE_NEEDED = "donor-choice-needed";
/** The donor's own payment slip or screenshot. Not one of the club's numbered receipts. */
export const PROOF_MIME_TYPES = [...IMAGE_MIME_TYPES, "application/pdf"] as const;
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;
export const PROOFS_PER_DONATION = 10;
/** 409 on sending a donation: its reference number is on a payment, or on a form that is still waiting. */
export const REFERENCE_USED = "reference-already-used";
/** Rejected submissions and their proofs are deleted after this many days (owner's rule; also in migration 0063). */
export const SUBMISSION_RETENTION_DAYS = 90;
export const SUBMISSION_STATUSES = ["pending", "accepted", "rejected"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

// ---------- Receipts, jobs, exports ----------------------------------
export const RECEIPT_STATUSES = ["issued", "emailed", "voided"] as const;

export const JOB_STATES = ["waiting", "active", "completed", "failed"] as const;
export type JobState = (typeof JOB_STATES)[number];

export const EXPORT_RESOURCES = ["donors", "donations", "payments", "projects", "receipts"] as const;
export const EXPORT_FORMATS = ["csv", "xlsx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

// ---------- Spreadsheet import ---------------------------------------
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;

/**
 * Columns of the import spreadsheet. One row = one donation (with an optional payment) by one
 * donor. Header names are matched loosely (case, spaces and punctuation are ignored) and the
 * aliases cover common spellings; unknown columns are ignored.
 */
export const IMPORT_COLUMNS = [
  { key: "donor_name", label: "Donor name", required: true, aliases: ["name", "donor", "full_name", "donor_full_name"] },
  { key: "email", label: "Email", required: false, aliases: ["email_address", "donor_email"] },
  { key: "phone", label: "Phone", required: false, aliases: ["mobile", "contact", "phone_number", "contact_number"] },
  { key: "city", label: "City", required: false, aliases: [] },
  { key: "country", label: "Country", required: false, aliases: [] },
  { key: "donation_date", label: "Donation date", required: true, aliases: ["date", "donated_on"] },
  { key: "amount", label: "Amount", required: true, aliases: ["donation_amount", "pledged", "pledge"] },
  { key: "currency", label: "Currency", required: false, aliases: [] },
  { key: "purpose", label: "Purpose", required: false, aliases: ["notes", "remarks", "project"] },
  { key: "payment_method", label: "Payment method", required: false, aliases: ["method", "mode", "payment_mode"] },
  { key: "payment_amount", label: "Payment amount", required: false, aliases: ["paid", "amount_paid", "received", "amount_received"] },
  { key: "payment_date", label: "Payment date", required: false, aliases: ["paid_on", "received_on"] },
  { key: "transaction_ref", label: "Transaction ref", required: false, aliases: ["reference", "ref", "transaction_reference", "txn", "txn_ref"] },
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number]["key"];

export const IMPORT_STATUSES = ["uploaded", "analysing", "ready", "committing", "committed", "failed"] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
