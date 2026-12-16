import { z } from "zod";
import { dateSchema } from "./common";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX, ANNOUNCEMENT_TITLE_MIN } from "./constants";

/**
 * Announcements: a message staff with `announcements:manage` write for every donor who has a
 * portal account. Plain text only. Never deleted: withdrawn.
 */
const title = z
  .string()
  .trim()
  .min(ANNOUNCEMENT_TITLE_MIN, `Enter a title of at least ${ANNOUNCEMENT_TITLE_MIN} characters`)
  .max(ANNOUNCEMENT_TITLE_MAX, `Use at most ${ANNOUNCEMENT_TITLE_MAX} characters`);
const body = z
  .string()
  .trim()
  .min(1, "Write the message")
  .max(ANNOUNCEMENT_BODY_MAX, `Use at most ${ANNOUNCEMENT_BODY_MAX.toLocaleString("en-US")} characters`);
/** The last day donors see it. Left out or null: shown until it is withdrawn. */
const expiresOn = z.union([dateSchema, z.null()]).optional();

/** POST /announcements — published to donors at once. */
export const announcementCreateSchema = z.object({ title, body, expiresOn });
export type AnnouncementCreate = z.infer<typeof announcementCreateSchema>;

/** PATCH /announcements/:id */
export const announcementUpdateSchema = z
  .object({ title: title.optional(), body: body.optional(), expiresOn })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Provide at least one field to update" });
export type AnnouncementUpdate = z.infer<typeof announcementUpdateSchema>;

/** Derived, never stored: withdrawn by staff, past its last day, or shown to donors now. */
export type AnnouncementStatus = "live" | "expired" | "withdrawn";

/** An announcement as staff see it. */
export interface Announcement {
  id: string;
  title: string;
  body: string;
  status: AnnouncementStatus;
  publishedAt: string;
  /** `YYYY-MM-DD`, the last day it is shown; null = until withdrawn. */
  expiresOn: string | null;
  withdrawnAt: string | null;
  /** Null when a super admin wrote it and the reader is not one. */
  authorName: string | null;
  /** Donor accounts that have marked it as read. */
  readCount: number;
}

/** GET /announcements */
export interface AnnouncementList {
  data: Announcement[];
  /** Donor accounts that can sign in today: who an announcement reaches. */
  audience: number;
}

/** An announcement as a donor sees it: no author, no figures. */
export interface DonorAnnouncement {
  id: string;
  title: string;
  body: string;
  publishedAt: string;
  read: boolean;
}

/** GET /donor-portal/announcements — the ones shown now, newest first. */
export interface DonorAnnouncementList {
  data: DonorAnnouncement[];
  unreadCount: number;
}
