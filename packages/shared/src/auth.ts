import { z } from "zod";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, type Permission, type UserRole } from "./constants";
import type { DataScope } from "./rbac";


export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** Password as typed at login: only bounded, never policy-checked (avoids leaking policy on login). */
const loginPasswordSchema = z.string().min(1).max(PASSWORD_MAX_LENGTH);

/** Password being set or reset. */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

export const loginBodySchema = z.object({
  email: emailSchema,
  password: loginPasswordSchema,
});
export type LoginBody = z.infer<typeof loginBodySchema>;

/** 6-digit TOTP code, or a recovery code (`xxxxx-xxxxx`). */
export const mfaCodeSchema = z
  .string()
  .trim()
  .regex(/^(\d{6}|[a-z0-9]{5}-[a-z0-9]{5})$/i, "Enter the 6-digit code or a recovery code");

export const mfaTicketSchema = z.string().min(20).max(4096);

export const mfaEnrollBodySchema = z.object({ ticket: mfaTicketSchema });
export type MfaEnrollBody = z.infer<typeof mfaEnrollBodySchema>;

export const mfaBodySchema = z.object({
  ticket: mfaTicketSchema,
  code: mfaCodeSchema,
});
export type MfaBody = z.infer<typeof mfaBodySchema>;

export const forgotPasswordBodySchema = z.object({ email: emailSchema });
export type ForgotPasswordBody = z.infer<typeof forgotPasswordBodySchema>;

export const resetPasswordBodySchema = z.object({
  token: z.string().min(20).max(256),
  password: newPasswordSchema,
});
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;

/** POST /auth/reset-password/check — is a reset link still usable? (Does not use it up.) */
export const resetTokenCheckSchema = z.object({ token: z.string().min(20).max(256) });
export type ResetTokenCheck = z.infer<typeof resetTokenCheckSchema>;
/** 200 when usable; 422 "invalid or expired" otherwise (same answer for every reason). */
export interface ResetTokenStatus {
  expiresAt: string;
}

/**
 * POST /auth/invite/check — is a staff invitation link still usable? (Does not use it up.)
 * 200 with who it is for; 422 `token` "invalid or expired" otherwise (one answer for every reason).
 */
export const inviteCheckSchema = z.object({ token: z.string().min(20).max(256) });
export type InviteCheck = z.infer<typeof inviteCheckSchema>;
export interface InviteStatus {
  email: string;
  fullName: string;
  roleLabel: string;
  expiresAt: string;
}

/**
 * POST /auth/invite/accept — the invited person chooses their password. Answers like POST
 * /auth/login (LoginResponse): staff roles that need two-step verification get
 * `{ mfaRequired: true, ticket, enrollmentRequired: true }` and continue at /mfa; otherwise
 * session cookies are set. 422 `token` when the link is invalid, used or expired; 422
 * `password` for a weak or breached password.
 */
export const inviteAcceptSchema = z.object({
  token: z.string().min(20).max(256),
  password: newPasswordSchema,
});
export type InviteAccept = z.infer<typeof inviteAcceptSchema>;

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  roleLabel: string;
  /** Short-lived signed URL of the profile picture, or null. */
  avatarUrl: string | null;
  /** True when this session passed the TOTP step. */
  mfa: boolean;
}

/**
 * POST /auth/login
 *  - `{ mfaRequired: false, user }`  → session cookies were set.
 *  - `{ mfaRequired: true, ticket, enrollmentRequired }` → continue at POST /auth/mfa
 *    (after POST /auth/mfa/enroll when `enrollmentRequired`).
 */
export type LoginResponse =
  | { mfaRequired: false; user: SessionUser }
  | { mfaRequired: true; ticket: string; enrollmentRequired: boolean };

/** POST /auth/mfa/enroll → secret to add to an authenticator app, and the ticket to confirm with. */
export interface MfaEnrollResponse {
  ticket: string;
  secret: string;
  otpauthUrl: string;
  /**
   * The same otpauth URL as a QR code to scan with the authenticator app (owner's request, 16 Dec
   * 2026): an SVG `data:` URI, ready for <img src>. It holds the secret, like `secret` itself, so
   * it is shown only during setup and never stored or logged.
   */
  qrCode: string;
}

/** POST /auth/mfa → session cookies set. `recoveryCodes` only on first enrolment (shown once). */
export interface MfaResponse {
  user: SessionUser;
  recoveryCodes?: string[];
}

/** GET /auth/me */
export interface MeResponse {
  /** Verified administrators: may open a read-only view of non-administrators. */
  canImpersonate?: boolean;
  /** Designated super user: may act (read and write) in any active user's portal. */
  superUser?: boolean;
  /** Present while an administrator is viewing this user's portal. */
  viewAs?: { id: string; expiresAt: string; canWrite: boolean };
  user: SessionUser;
  permissions: Permission[];
  /** Which records this user sees: all, or only those they added (their role's setting). */
  dataScope: DataScope;
}

/** GET /auth/sessions */
export interface AuthSession {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

/** Cookie names. Access/refresh are httpOnly; the CSRF cookie is deliberately JS-readable. */
