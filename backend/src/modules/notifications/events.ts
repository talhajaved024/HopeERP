import type { Executor } from "../../db/client";
import { notifications } from "../../db/tables";

/**
 * What a notification stores besides its kind: a few display fields, never donor e-mail or
 * phone numbers. Labels (payment method, anomaly kind, severity) are stored as codes and turned
 * into words from the database when the notification is read.
 */
export interface NotificationSummary {
  /** Donor name, project title, file name, anomaly subject (address or account). */
  subject?: string;
  /** Donor or project code. */
  code?: string;
  amount?: string;
  currency?: string;
  /** Payment method code (app.payment_methods). */
  method?: string;
  /** A payment's donation, which is what the notification opens. */
  donationId?: string;
  counts?: { donors: number; donations: number; payments: number };
  /** Anomaly kind and severity codes (app.status_labels). */
  anomalyKind?: string;
  severity?: string;
}

export type NotificationEntity = "donor" | "donation" | "payment" | "project" | "import" | "anomaly" | "submission" | "media_review" | "family_review";

export interface NotificationInput {
  kind: string;
  /** Who caused it; null for the system (the security monitor). */
  actorId: string | null;
  entity?: { type: NotificationEntity; id: string };
  summary?: NotificationSummary;
}

const MAX_TEXT = 200;
const clip = (value: string | undefined) => (value === undefined ? undefined : value.slice(0, MAX_TEXT));

/**
 * Records a notification. Call it with the transaction that makes the change: it commits (and
 * wakes the live stream, via the table's pg_notify trigger) only if the change does.
 */
export async function notify(tx: Executor, event: NotificationInput): Promise<void> {
  const summary: NotificationSummary = { ...event.summary, subject: clip(event.summary?.subject), code: clip(event.summary?.code) };
  await tx.insert(notifications).values({
    kind: event.kind,
    actorId: event.actorId,
    entityType: event.entity?.type ?? null,
    entityId: event.entity?.id ?? null,
    summary: JSON.parse(JSON.stringify(summary)) as Record<string, unknown>,
  });
}
