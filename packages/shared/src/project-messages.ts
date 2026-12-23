import { z } from "zod";
import { idSchema } from "./common";
import type { MessageStatus } from "./constants";
import type { ImageStage } from "./projects";
import { whatsappFromSchema, type WhatsappNumber } from "./receipts";

/**
 * A project's approved photos and videos, or its completion report, sent to its donors on WhatsApp
 * (migration 0068). Permission `projects:message`. Managers reach every donor whose donation is allocated
 * to the project; a project manager only donors that a project manager added.
 *
 * GET  /projects/:id/whatsapp          → ProjectWhatsapp: what the send window shows.
 * POST /projects/:id/whatsapp          (Idempotency-Key: one per opened window) → 201 ProjectMessage. Sent in
 *                                        the background, one donor after another; read the message again to follow it.
 * GET  /projects/:id/whatsapp/messages → { data: ProjectMessage[] }, newest first.
 * GET  /project-messages/:id           → ProjectMessageDetail, with every donor's state.
 * POST /project-messages/:id/cancel    → ProjectMessageDetail. Stops what has not gone out yet.
 *
 * When a number's daily limit is reached or it is disconnected, the rest wait and go out by themselves
 * later (for up to 7 days); each waiting donor's `detail` says why.
 */
export const PROJECT_MESSAGE_FILES_MAX = 10;
export const PROJECT_MESSAGE_TEXT_MAX = 700;
/** All files of one WhatsApp message together. */
export const PROJECT_MESSAGE_TOTAL_BYTES = 36_000_000;
/** A photo is sent as a smaller JPEG; counted as this much. */
export const PROJECT_MESSAGE_PHOTO_BYTES = 1_000_000;

/** What the chosen files count towards PROJECT_MESSAGE_TOTAL_BYTES. `bytes`: only videos'. */
export const projectMessageBytes = (files: { kind: "image" | "video"; bytes: number }[]): number =>
  files.reduce((sum, f) => sum + (f.kind === "video" ? f.bytes : PROJECT_MESSAGE_PHOTO_BYTES), 0);

const text = z.string().trim().max(PROJECT_MESSAGE_TEXT_MAX, `Keep the message under ${PROJECT_MESSAGE_TEXT_MAX} characters`).default("");
const unique = (ids: string[]) => new Set(ids).size === ids.length;
const donorIds = z.array(idSchema).min(1, "Choose at least one donor").max(1000).refine(unique, "The same donor is listed twice");

export const projectMessageCreateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("media"),
    /** Ids of approved photos and videos (ProjectImage, ProjectVideo), in the order they are sent. */
    mediaIds: z
      .array(idSchema)
      .min(1, "Choose at least one photo or video")
      .max(PROJECT_MESSAGE_FILES_MAX, `Choose at most ${PROJECT_MESSAGE_FILES_MAX} photos and videos`)
      .refine(unique, "The same photo is listed twice"),
    donorIds,
    /** A number from the list. Never guessed: without a list nothing can be sent. */
    from: whatsappFromSchema,
    /** "{name}" becomes the donor's name. Shown with the first file; each file also says Before, During or After. */
    text,
  }),
  z.object({ kind: z.literal("report"), donorIds, from: whatsappFromSchema, text }),
]);
export type ProjectMessageCreate = z.infer<typeof projectMessageCreateSchema>;
export type ProjectMessageCreateInput = z.input<typeof projectMessageCreateSchema>;

export interface ProjectWhatsappDonor {
  donorId: string;
  donorCode: string;
  fullName: string;
  /** "+92 300 ••• 4567", the middle always hidden. Null when there is no usable number. */
  phone: string | null;
  /**
   * Why this donor can't be chosen. `same-number`: another donor in the list has this number and is asked
   * instead, so that nobody gets the message twice.
   */
  blocker: "no-phone" | "same-number" | null;
  /** Photos and videos this donor already got, or is about to get. */
  receivedMediaIds: string[];
  /** The completion report has gone, or is about to go, to this donor. */
  receivedReport: boolean;
  lastSentAt: string | null;
}

/** GET /projects/:id/whatsapp. The photos and videos themselves: GET /projects/:id/images and /videos. */
export interface ProjectWhatsapp {
  donors: ProjectWhatsappDonor[];
  /** Donors of the project this user may not message (a project manager: donors others added). */
  otherDonors: number;
  /** Null: WhatsApp isn't set up, or did not answer. Say so and disable Send. */
  numbers: WhatsappNumber[] | null;
  configured: boolean;
  /** Null when there is no completion report. `ready`: its PDF is made. */
  report: { reportNo: string; ready: boolean } | null;
  /** Suggested messages, with {name}. */
  suggested: { media: string; report: string };
}

export interface ProjectMessage {
  id: string;
  projectId: string;
  kind: "media" | "report";
  text: string;
  /** The id of the number it is sent from. */
  from: string;
  reportNo: string | null;
  /** Null ids: the photo or video was deleted from the project since. */
  files: { mediaId: string | null; kind: "image" | "video" | null; stage: ImageStage | null; thumbUrl: string | null }[];
  counts: Record<MessageStatus, number>;
  /** False once nothing is waiting or being sent. */
  active: boolean;
  /** The user may stop it, and something is still waiting. */
  canCancel: boolean;
  /** Null when it is a super admin and the reader is not. */
  createdByName: string | null;
  createdAt: string;
}

export interface ProjectMessageDetail extends ProjectMessage {
  recipients: {
    donorId: string;
    donorCode: string;
    fullName: string;
    /** Labels: status kind `message_status`. */
    status: MessageStatus;
    /** Why it waits, or was not sent. */
    detail: string | null;
    /** When a waiting one is tried next. */
    nextAttemptAt: string | null;
    updatedAt: string;
  }[];
}
