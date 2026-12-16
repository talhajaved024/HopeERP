import { z } from "zod";
import { optionalText, paginationQuerySchema } from "./common";

/** Security monitoring (migration 0018). Only `security:manage` (super admins) can use these. */

export const ANOMALY_STATUSES = ["open", "resolved"] as const;
export type AnomalyStatus = (typeof ANOMALY_STATUSES)[number];

export interface SecurityAnomaly {
  id: string;
  /** Code from status_labels kind `anomaly_kind` (injection_probe, password_spraying…). */
  kind: string;
  severity: "low" | "medium" | "high";
  subjectType: "ip" | "network" | "account" | "fingerprint";
  /** The IP address, network (CIDR), account or client fingerprint the pattern is about. */
  subject: string;
  firstSeen: string;
  lastSeen: string;
  eventCount: number;
  status: AnomalyStatus;
  resolvedAt: string | null;
  /** Active block covering the subject, if any. */
  blockedUntil: string | null;
  blocked: boolean;
  details: Record<string, unknown>;
}

export interface SecurityEvent {
  id: number;
  occurredAt: string;
  kind: string;
  ip: string | null;
  target: string | null;
  fingerprint: string | null;
  method: string | null;
  path: string | null;
  userAgent: string | null;
  detail: string | null;
  count: number;
}

export interface IpBlock {
  id: string;
  network: string;
  reason: string;
  automatic: boolean;
  /**
   * The block shares addresses with the server's allowlist (the office network). An automatic
   * block is not applied to those addresses; a block made by hand is applied to them too.
   */
  onAllowlist: boolean;
  createdByName: string | null;
  createdAt: string;
  /** null: until lifted by hand. */
  expiresAt: string | null;
  anomalyId: string | null;
}

export const anomalyListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(ANOMALY_STATUSES).optional(),
  kind: optionalText(40),
});
export type AnomalyListQuery = z.infer<typeof anomalyListQuerySchema>;

/** An IPv4/IPv6 address, or a network in CIDR notation. Checked again by the database. */
const network = z
  .string()
  .trim()
  .min(2)
  .max(49)
  .regex(/^[0-9a-fA-F:.]+(\/\d{1,3})?$/, "Enter an IP address or a network such as 203.0.113.0/24");

export const ipBlockCreateSchema = z.object({
  network,
  /** Minutes; omitted or null = until lifted by hand. */
  minutes: z.number().int().min(5).max(525_600).nullable().optional(),
  reason: z.string().trim().min(3, "Say why").max(300),
});
export type IpBlockCreate = z.infer<typeof ipBlockCreateSchema>;
