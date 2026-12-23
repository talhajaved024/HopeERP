import { z } from "zod";
import { idSchema, optionalText, paginationQuerySchema } from "./common";
import {
  IMAGE_MAX_BYTES,
  IMAGE_MIME_TYPES,
  MEDIA_CAPTION_MAX,
  PROJECT_VIDEO_MAX_BYTES,
  PROJECT_VIDEO_MIME_TYPES,
  REVIEW_STATUSES,
  type ReviewStatus,
} from "./constants";
import { imageStageSchema, type ImageStage } from "./projects";
import type { VendorRef } from "./vendors";

/**
 * Photos and videos of a project's work (migration 0067). Whoever uploads them, vendor or staff, they
 * wait until someone with `media:review` approves them; only then are they on the project, for staff,
 * for its donors and for the completion report. An upload by someone who may review is approved at once.
 *
 * Uploading: 1. `…/uploads/presign` gives a link; the browser PUTs the file there with the same
 * Content-Type. 2. `…/uploads` with the `key` creates the upload, `processing`. 3. Read it again until
 * it is `pending` (or `approved`), or `failed` with the reason. A video takes up to a few minutes.
 */
export const projectUploadPresignSchema = z
  .object({
    mimeType: z.enum([...IMAGE_MIME_TYPES, ...PROJECT_VIDEO_MIME_TYPES], "Use a JPEG, PNG or WebP photo, or an MP4, MOV or WebM video"),
    bytes: z.number().int().min(1),
    stage: imageStageSchema,
  })
  .superRefine((v, ctx) => {
    const video = v.mimeType.startsWith("video/");
    if (v.bytes > (video ? PROJECT_VIDEO_MAX_BYTES : IMAGE_MAX_BYTES))
      ctx.addIssue({ code: "custom", path: ["bytes"], message: video ? "Videos can be at most 300 MB" : "Photos can be at most 10 MB" });
  });
export type ProjectUploadPresign = z.infer<typeof projectUploadPresignSchema>;

export const projectUploadCreateSchema = z.object({
  key: z.string().min(10).max(300),
  caption: optionalText(MEDIA_CAPTION_MAX),
});
export type ProjectUploadCreate = z.infer<typeof projectUploadCreateSchema>;

/** What the uploader sees of a photo or video in review. Links stop working after an hour. */
export interface UploadInReview {
  id: string;
  projectId: string;
  kind: "image" | "video";
  stage: ImageStage;
  /** Labels: status kind `review_status`. */
  status: ReviewStatus;
  caption: string | null;
  /** Null while processing, and for a failed one. For a video: a still picture. */
  thumbUrl: string | null;
  url: string | null;
  mimeType: string | null;
  bytes: number | null;
  widthPx: number | null;
  heightPx: number | null;
  /** Videos only. */
  durationSeconds: number | null;
  /** Why it can't be used (`failed`). */
  failure: string | null;
  /** What the reviewer wrote when rejecting it. */
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** GET /project-uploads (permission `media:review`). */
export interface ProjectUpload extends UploadInReview {
  projectCode: string;
  projectTitle: string;
  /** Who sent it: a vendor, or a staff member (name null when it is a super admin and the reader is not). */
  vendor: VendorRef | null;
  uploadedByName: string | null;
  decidedByName: string | null;
  /** False for a video over WhatsApp's 16 MB: it can be shown in the portals, not sent on WhatsApp. */
  fitsWhatsapp: boolean;
}

export const reviewListQuerySchema = paginationQuerySchema.extend({
  status: z.enum([...REVIEW_STATUSES, "all"]).default("pending"),
  projectId: idSchema.optional(),
});
export type ReviewListQuery = z.infer<typeof reviewListQuerySchema>;

const REVIEW_BATCH_MAX = 50;
/** Every id at most once: a decision is made for each photo exactly one time. */
const unique = <T>(of: (item: T) => string) => (items: T[]) => new Set(items.map(of)).size === items.length;

/** POST /project-uploads/approve. All of them, or none (409 when one is no longer waiting). */
export const uploadsApproveSchema = z.object({
  items: z
    .array(z.object({ id: idSchema, stage: imageStageSchema.optional(), caption: z.string().trim().max(MEDIA_CAPTION_MAX).nullable().optional() }))
    .min(1, "Choose at least one photo or video")
    .max(REVIEW_BATCH_MAX, "Approve at most 50 at a time")
    .refine(unique((i: { id: string }) => i.id), "The same photo is listed twice"),
});
export type UploadsApprove = z.infer<typeof uploadsApproveSchema>;

const decisionNote = z.string({ error: "Say why" }).trim().min(3, "Say why, so it can be done again").max(500);

/** POST /project-uploads/reject. The note is shown to whoever uploaded them. */
export const uploadsRejectSchema = z.object({
  ids: z.array(idSchema).min(1).max(REVIEW_BATCH_MAX, "Reject at most 50 at a time").refine(unique((id: string) => id), "The same photo is listed twice"),
  note: decisionNote,
});
export type UploadsReject = z.infer<typeof uploadsRejectSchema>;

/** An approved video of a project: GET /projects/:id/videos. Links stop working after an hour. */
export interface ProjectVideo {
  id: string;
  projectId: string;
  stage: ImageStage;
  caption: string | null;
  sortOrder: number;
  widthPx: number | null;
  heightPx: number | null;
  durationSeconds: number;
  bytes: number;
  fitsWhatsapp: boolean;
  posterUrl: string;
  url: string;
  createdAt: string;
}

/** `:id` is the project. */
export const projectVideoParamsSchema = z.object({ id: idSchema, videoId: idSchema });

// ---------- Families a vendor added ------------------------------------------

/** What the vendor sees of a family they sent. */
export interface FamilyInReview {
  id: string;
  projectId: string;
  headOfFamily: string;
  familyCount: number;
  peopleCount: number | null;
  contact: string | null;
  notes: string | null;
  /** `pending`, `approved` or `rejected`. */
  status: ReviewStatus;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** GET /family-submissions (permission `media:review`). Approved ones are the project's beneficiaries. */
export interface FamilySubmission extends FamilyInReview {
  projectCode: string;
  projectTitle: string;
  vendor: VendorRef;
  decidedByName: string | null;
}

/** POST /family-submissions/:id/reject. The note is shown to the vendor. */
export const familyRejectSchema = z.object({ note: decisionNote });
export type FamilyReject = z.infer<typeof familyRejectSchema>;
