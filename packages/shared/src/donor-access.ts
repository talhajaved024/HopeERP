import { z } from "zod";
import { idSchema, optionalText, paginationQuerySchema } from "./common";

/**
 * Staff side of donor portal accounts (owner's decisions, 16 Dec 2026):
 *  - Staff give a donor portal access from the donor's page: a one-time setup code that, with the
 *    Donor ID, lets the donor choose a password (`/donor/setup`). The same code also resets the
 *    password of a donor who already has an account and cannot use email.
 *  - A donor who signs up online and types a phone number that is on a staff-added record must be
 *    confirmed by staff before the account sees that record (a typed number proves nothing).
 */

/** A donor record's portal account, as staff see it. Labels: status kind `portal_access`. */
export const PORTAL_ACCESS_STATUSES = ["none", "code_issued", "pending", "active", "inactive"] as const;
export type PortalAccessStatus = (typeof PORTAL_ACCESS_STATUSES)[number];

/** Labels: status kind `donor_link_status`. */
export const DONOR_LINK_REQUEST_STATUSES = ["pending", "confirmed", "rejected", "cancelled"] as const;
export type DonorLinkRequestStatus = (typeof DONOR_LINK_REQUEST_STATUSES)[number];

/** A donor account that asked to be linked to a staff-added record. */
export interface DonorLinkRequest {
  id: string;
  /** The record the account asked for. */
  donorId: string;
  donorCode: string;
  donorName: string;
  /** The name on the account (from Google or the registration form). */
  requestedName: string;
  /** The account's email address. Shown only to staff who may decide the request. */
  requestedEmail: string | null;
  /** How the account signs in. */
  signInMethod: "google" | "password";
  status: DonorLinkRequestStatus;
  createdAt: string;
  decidedAt: string | null;
  /** Null when a super admin decided and the reader is not one, or nobody decided yet. */
  decidedByName: string | null;
  decisionNote: string | null;
}

/** GET /donors/:id/portal-access */
export interface DonorPortalAccess {
  status: PortalAccessStatus;
  account: {
    isActive: boolean;
    createdAt: string;
    lastLoginAt: string | null;
    /** Ways the donor can sign in: with a password (email or Donor ID) and/or Google. */
    hasPassword: boolean;
    google: boolean;
    /** Set up from a staff code: signs in with the Donor ID. */
    setUpWithCode: boolean;
    /** Only for staff who own the donor record (or see all records). */
    email: string | null;
  } | null;
  /** The live setup code, if one was given and not used, cancelled or expired. The code itself is never shown again. */
  code: {
    createdAt: string;
    expiresAt: string;
    attemptsLeft: number;
    /** Null when a super admin issued it and the reader is not one. */
    createdByName: string | null;
  } | null;
  /** Requests waiting for a decision on this record. */
  pendingRequests: DonorLinkRequest[];
  /** The caller may give a setup code and decide link requests for this donor. */
  canManage: boolean;
}

/**
 * POST /donors/:id/portal-access/code — answered once. The code is not stored in readable form, so
 * staff pass it to the donor now (in person, by phone or WhatsApp). A new code cancels the previous one.
 */
export interface DonorAccessCodeIssued {
  donorCode: string;
  fullName: string;
  /** Formatted for reading out: `ABCD-EFGH`. */
  code: string;
  expiresAt: string;
  /** The donor already has an account: the code sets a new password for it. */
  resetsExistingAccount: boolean;
}

/** GET /donor-link-requests */
export const donorLinkRequestListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["pending", "confirmed", "rejected", "cancelled", "all"]).default("pending"),
});
export type DonorLinkRequestListQuery = z.infer<typeof donorLinkRequestListQuerySchema>;

/** POST /donor-link-requests/:id/reject — the note is shown to the donor. */
export const donorLinkRejectSchema = z.object({ note: optionalText(500) });
export type DonorLinkReject = z.infer<typeof donorLinkRejectSchema>;

export const donorLinkRequestParamsSchema = z.object({ id: idSchema });
