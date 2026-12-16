import { z } from "zod";
import type { LookupTone } from "./lookups";

/**
 * In-app notifications (migration 0019). Which roles receive which kinds, and the permission
 * each kind needs, are data in the database; every read is filtered by the reader's role.
 */

/** Notification ids are positive bigints, sent as strings. */
export const notificationIdSchema = z.string().regex(/^[1-9]\d{0,17}$/, "Invalid notification id");
export const notificationIdParamsSchema = z.object({ id: notificationIdSchema });

export const NOTIFICATION_PAGE_MAX = 50;

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(NOTIFICATION_PAGE_MAX).default(20),
  /** Only notifications older than this id (the previous page's `nextCursor`). */
  before: notificationIdSchema.optional(),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export interface NotificationItem {
  id: string;
  /** Code from app.notification_kinds (donor_created, payment_recorded, anomaly_detected…). */
  kind: string;
  /** The kind's label and tone, from the database. */
  label: string;
  tone: LookupTone;
  /** What it is about: a donor's name, a project's title, an address… */
  subject: string | null;
  /** A second line: a code, a payment method, counts. */
  detail: string | null;
  /** Decimal string with its currency, for donations and payments. */
  amount: string | null;
  currency: string | null;
  /** Portal path of the record, when there is one to open. */
  href: string | null;
  /** Who did it. Null for system events, and for a super admin seen by anyone else. */
  actorName: string | null;
  createdAt: string;
  read: boolean;
}

export interface NotificationList {
  /** False when the reader's role receives no notifications at all (the portal hides the bell). */
  enabled: boolean;
  data: NotificationItem[];
  /** Unread notifications this user can see, capped at NOTIFICATION_UNREAD_CAP. */
  unreadCount: number;
  nextCursor: string | null;
}

export const NOTIFICATION_UNREAD_CAP = 100;

/** Server-Sent Events on GET /v1/notifications/stream. Each carries ids only, never content. */
export const NOTIFICATION_STREAM_EVENT = "notification";
export interface NotificationStreamEvent {
  id: string;
}
