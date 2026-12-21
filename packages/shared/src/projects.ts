import { z } from "zod";
import {
  changesSomething,
  currencySchema,
  dateSchema,
  expectedRevision,
  idSchema,
  moneySchema,
  nullableText,
  optionalText,
  paginationQuerySchema,
  positiveMoneySchema,
  type Revisioned,
} from "./common";
import { vendorIdSchema, type VendorRef } from "./vendors";
import { COMPLETION_REASON_MAX, COMPLETION_REASON_MIN } from "./project-rules";
import {
  DEFAULT_CURRENCY,
  IMAGE_MAX_BYTES,
  IMAGE_MIME_TYPES,
  IMAGE_STAGES,
  PROJECT_STATUSES,
  type ProjectStatus,
} from "./constants";

export const projectStatusSchema = z.enum(PROJECT_STATUSES);


/** "" and null both mean "not provided" (also keeps z.coerce.number from turning null into 0). */
const emptyToUndefined = (v: unknown) =>
  v === null || (typeof v === "string" && v.trim() === "") ? undefined : v;
const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const title = z.string().trim().min(2, "Enter a project title").max(200);
const projectType = z.string().trim().min(2, "Enter a project type").max(80);
/** Mirrors the DB CHECK: the link must be https. */
const mapsUrl = z
  .url({ protocol: /^https$/, error: "Enter a link that starts with https://" })
  .max(500);
const latitude = z.coerce.number("Enter a latitude between -90 and 90").min(-90).max(90);
const longitude = z.coerce.number("Enter a longitude between -180 and 180").min(-180).max(180);
const progressPct = z.coerce.number("Enter a whole number from 0 to 100").int().min(0).max(100);

const COORDS_MESSAGE = "Enter both latitude and longitude, or neither";
const DATES_MESSAGE = "Completion date cannot be before the start date";

// ---------- Projects -------------------------------------------------
export const projectCreateSchema = z
  .object({
    title,
    /** Required when the project has types, empty when it has none (`projectTypesFor`; the API decides). */
    projectType: z.preprocess(emptyToUndefined, projectType.optional()),
    /** A vendor from GET /vendors/options, or none. */
    vendorId: z.preprocess(emptyToUndefined, vendorIdSchema.optional()),
    representative: optionalText(160),
    deploymentArea: optionalText(160),
    address: optionalText(500),
    mapsUrl: z.preprocess(emptyToUndefined, mapsUrl.optional()),
    latitude: z.preprocess(emptyToUndefined, latitude.optional()),
    longitude: z.preprocess(emptyToUndefined, longitude.optional()),
    estimatedCost: z.preprocess(emptyToUndefined, moneySchema.optional()),
    currency: currencySchema.default(DEFAULT_CURRENCY),
    status: projectStatusSchema.default("planned"),
    progressPct: z.preprocess(emptyToUndefined, progressPct.optional()),
    startDate: z.preprocess(emptyToUndefined, dateSchema.optional()),
    completionDate: z.preprocess(emptyToUndefined, dateSchema.optional()),
  })
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    path: ["longitude"],
    message: COORDS_MESSAGE,
  })
  .refine((v) => !v.startDate || !v.completionDate || v.completionDate >= v.startDate, {
    path: ["completionDate"],
    message: DATES_MESSAGE,
  });
export type ProjectCreate = z.infer<typeof projectCreateSchema>;
export type ProjectCreateInput = z.input<typeof projectCreateSchema>;

/**
 * PATCH: every field optional; `null` (or "") clears an optional field. Rules that need the
 * stored values (coordinates pair, date order, completed ⇒ completion date) are enforced by the API.
 */
export const projectUpdateSchema = z
  .object({
    expectedRevision,
    title: title.optional(),
    projectType: z.preprocess(emptyToNull, projectType.nullable().optional()),
    vendorId: z.preprocess(emptyToNull, vendorIdSchema.nullable().optional()),
    representative: nullableText(160),
    deploymentArea: nullableText(160),
    address: nullableText(500),
    mapsUrl: z.preprocess(emptyToNull, mapsUrl.nullable().optional()),
    latitude: z.preprocess(emptyToNull, z.union([z.null(), latitude]).optional()),
    longitude: z.preprocess(emptyToNull, z.union([z.null(), longitude]).optional()),
    estimatedCost: z.preprocess(emptyToNull, moneySchema.nullable().optional()),
    currency: currencySchema.optional(),
    status: projectStatusSchema.optional(),
    progressPct: progressPct.optional(),
    startDate: z.preprocess(emptyToNull, dateSchema.nullable().optional()),
    completionDate: z.preprocess(emptyToNull, dateSchema.nullable().optional()),
    /**
     * Why the project is being completed although the donations allocated to it are less than
     * its estimated cost. Required by the API in exactly that case (see project-rules.ts).
     */
    completionReason: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .min(COMPLETION_REASON_MIN, `Give a reason of at least ${COMPLETION_REASON_MIN} characters`)
        .max(COMPLETION_REASON_MAX)
        .optional(),
    ),
  })
  .refine(changesSomething, {
    message: "Provide at least one field to update",
  });
export type ProjectUpdate = z.infer<typeof projectUpdateSchema>;
export type ProjectUpdateInput = z.input<typeof projectUpdateSchema>;

export const projectListQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(emptyToUndefined, projectStatusSchema.optional()),
  area: optionalText(160),
  type: optionalText(80),
  /** Exactly this title, whatever its case. */
  title: optionalText(200),
  /** `true` = only projects that can still receive money (not completed or cancelled). */
  open: z.preprocess(emptyToUndefined, z.enum(["true"]).optional()),
  /** Matches the title (contains) or the project code (prefix). */
  search: optionalText(100),
});
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;

export interface Project extends Revisioned {
  id: string;
  /**
   * "FH01178-026" for types with a serial series: the two digits after the letters count the
   * project's donors, so the text changes. Refer to a project by `id`, never by this.
   */
  projectCode: string;
  /** null: the project's name has no types in Admin → Lookups. */
  projectType: string | null;
  title: string;
  /** Staff only; never part of a donor response. */
  vendor: VendorRef | null;
  representative: string | null;
  deploymentArea: string | null;
  address: string | null;
  mapsUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  estimatedCost: string | null;
  currency: string;
  status: ProjectStatus;
  progressPct: number;
  startDate: string | null;
  completionDate: string | null;
  /** Sum of allocations to this project. */
  allocated: string;
  /** estimatedCost − allocated; null when no estimate is set. Negative when over-funded. */
  fundingGap: string | null;
  /** Distinct donors whose donations are allocated here. */
  donorCount: number;
  /** The reason given when it was completed with less allocated than its estimated cost; otherwise null. */
  completionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

/** GET /projects/:id */
export interface ProjectDetail extends Project {
  /** Sum of family_count over the project's beneficiaries. */
  familiesServed: number;
  /**
   * How much of `allocated` has actually been received: each allocation counts in the proportion
   * its donation has been paid. Allocations are made from pledges, so this can be less.
   */
  allocatedReceived: string;
}

/** GET /projects/:id/funding — read from the `v_project_funding` view. */
export interface ProjectFunding {
  projectId: string;
  estimatedCost: string | null;
  currency: string;
  allocated: string;
  fundingGap: string | null;
  donorCount: number;
}

// ---------- Beneficiaries --------------------------------------------
const familyCount = z.coerce.number("Enter a whole number").int().min(1, "At least one family").max(100_000);
const peopleCount = z.coerce.number("Enter a whole number").int().min(1, "At least one person").max(1_000_000);

export const beneficiaryCreateSchema = z.object({
  headOfFamily: optionalText(160),
  familyCount: z.preprocess(emptyToUndefined, familyCount.default(1)),
  peopleCount: z.preprocess(emptyToUndefined, peopleCount.optional()),
  /** Phone or other contact detail. Stored encrypted; returned only to users who can edit projects. */
  contact: optionalText(200),
  notes: optionalText(2000),
});
export type BeneficiaryCreate = z.infer<typeof beneficiaryCreateSchema>;
export type BeneficiaryCreateInput = z.input<typeof beneficiaryCreateSchema>;

export const beneficiaryUpdateSchema = z
  .object({
    headOfFamily: nullableText(160),
    familyCount: familyCount.optional(),
    peopleCount: z.preprocess(emptyToNull, z.union([z.null(), peopleCount]).optional()),
    contact: nullableText(200),
    notes: nullableText(2000),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Provide at least one field to update",
  });
export type BeneficiaryUpdate = z.infer<typeof beneficiaryUpdateSchema>;

/** `:id` is the project, `:bid` the beneficiary. */
export const beneficiaryParamsSchema = z.object({ id: idSchema, bid: idSchema });

export interface Beneficiary {
  id: string;
  projectId: string;
  headOfFamily: string | null;
  familyCount: number;
  peopleCount: number | null;
  /** Decrypted contact detail; null when there is none or the caller may not see it. */
  contact: string | null;
  hasContact: boolean;
  notes: string | null;
  createdAt: string;
}

// ---------- Project images --------------------------------------------
export const imageStageSchema = z.enum(IMAGE_STAGES);
export type ImageStage = z.infer<typeof imageStageSchema>;


/** POST /projects/:id/images/presign */
export const imagePresignSchema = z.object({
  mimeType: z.enum(IMAGE_MIME_TYPES, "Use a JPEG, PNG or WebP image"),
  bytes: z.number().int().min(1).max(IMAGE_MAX_BYTES, "Images can be at most 10 MB"),
  stage: imageStageSchema,
});
export type ImagePresign = z.infer<typeof imagePresignSchema>;

export interface ImagePresigned {
  uploadUrl: string;
  key: string;
}

/** POST /projects/:id/images/confirm */
export const imageConfirmSchema = z.object({
  key: z.string().min(10).max(300),
  caption: optionalText(300),
});
export type ImageConfirm = z.infer<typeof imageConfirmSchema>;

/** PATCH /projects/:id/images/:imageId */
export const imageUpdateSchema = z
  .object({
    caption: nullableText(300),
    stage: imageStageSchema.optional(),
    sortOrder: z.number().int().min(0).max(30_000).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Provide at least one field to update",
  });
export type ImageUpdate = z.infer<typeof imageUpdateSchema>;

/** `:id` is the project, `:imageId` the image. */
export const imageParamsSchema = z.object({ id: idSchema, imageId: idSchema });

export interface ProjectImage {
  id: string;
  projectId: string;
  stage: ImageStage;
  caption: string | null;
  sortOrder: number;
  widthPx: number | null;
  heightPx: number | null;
  /** Short-lived signed URLs to the WebP variants (400 / 1200 / 2560 px wide at most). */
  urls: { thumb: string; medium: string; full: string };
  createdAt: string;
}

// ---------- Completion report -----------------------------------------
export const completionReportSchema = z.object({
  summary: optionalText(4000),
});
export type CompletionReportInput = z.infer<typeof completionReportSchema>;

export const completionReportPreviewQuerySchema = z.object({
  summary: optionalText(4000),
});

export interface CompletionReport {
  projectId: string;
  reportNo: string;
  summary: string | null;
  familiesServed: number;
  generatedAt: string;
  /** False until the worker has rendered and stored the PDF. */
  pdfReady: boolean;
}

/** 202 response of POST /projects/:id/completion-report. */
export interface CompletionReportQueued {
  reportNo: string;
  jobId: string;
}

// ---------- Allocations (donation → project) --------------------------
export const allocationCreateSchema = z.object({
  donationId: idSchema,
  projectId: idSchema,
  amount: positiveMoneySchema,
});
export type AllocationCreate = z.infer<typeof allocationCreateSchema>;
export type AllocationCreateInput = z.input<typeof allocationCreateSchema>;

export const allocationUpdateSchema = z.object({ amount: positiveMoneySchema });
export type AllocationUpdate = z.infer<typeof allocationUpdateSchema>;

export const allocationListQuerySchema = paginationQuerySchema.extend({
  donationId: z.preprocess(emptyToUndefined, idSchema.optional()),
  projectId: z.preprocess(emptyToUndefined, idSchema.optional()),
});
export type AllocationListQuery = z.infer<typeof allocationListQuerySchema>;

export interface Allocation {
  id: string;
  donationId: string;
  donorId: string;
  donorName: string;
  donorCode: string;
  projectId: string;
  projectCode: string;
  projectTitle: string;
  amount: string;
  /** Always the donation's currency (which must equal the project's). */
  currency: string;
  allocatedAt: string;
}
