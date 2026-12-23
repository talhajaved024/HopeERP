import { z } from "zod";
import { emailSchema, newPasswordSchema } from "./auth";
import { optionalText, paginationQuerySchema } from "./common";
import { AVATAR_MAX_BYTES, IMAGE_MIME_TYPES, PASSWORD_MAX_LENGTH, type UserRole } from "./constants";
import { userRoleSchema } from "./rbac";

const fullName = z.string().trim().min(2, "Enter the user's full name").max(120);
const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/**
 * POST /admin/users/avatar-uploads — a five-minute URL accepting one image of the declared type
 * and size (at most 5 MB), under a quarantine prefix. Its `key` is then sent as `avatarKey` when
 * creating or updating the user; the API checks the image and stores a 256 px copy.
 */
export const avatarPresignSchema = z.object({
  mimeType: z.enum(IMAGE_MIME_TYPES, "Use a JPEG, PNG or WebP image"),
  bytes: z.number().int().positive().lt(AVATAR_MAX_BYTES, "The picture must be smaller than 5 MB"),
});
export type AvatarPresign = z.infer<typeof avatarPresignSchema>;
export interface AvatarPresigned {
  uploadUrl: string;
  key: string;
}
export const avatarKeySchema = z.string().regex(/^quarantine\/avatars\/[0-9a-f-]{36}$/, "Upload the picture again");

/**
 * POST /admin/users — invites a staff member. No password: the API emails a link (valid for
 * STAFF_INVITE_TTL_MINUTES) where the person chooses their own, then sets up two-step
 * verification. 201 with the new AdminUser, whose `invitation` is "pending". Any role with
 * `users:manage` may invite; only a super admin may give the super admin role.
 */
export const userCreateSchema = z.object({
  email: emailSchema,
  fullName,
  role: userRoleSchema,
  avatarKey: avatarKeySchema.optional(),
});
export type UserCreate = z.infer<typeof userCreateSchema>;
export type UserCreateInput = z.input<typeof userCreateSchema>;

/**
 * PATCH /admin/users/:id. The API refuses changes to your own `role` or `isActive`.
 * Changing the role or deactivating signs the user out everywhere.
 *
 * `assistantManager`: appoints the user as Assistant Manager (true) or ends it (false). They keep their own
 * `role`; while appointed they work with Manager Operations' powers, except managing staff accounts. It
 * signs them out everywhere, so it applies at once. 403 on your own account; 422 on `assistantManager` for
 * a deactivated user or one whose role already manages users. Deactivating the user, or giving them a
 * role that manages users, ends the appointment.
 */
export const userUpdateSchema = z
  .object({
    fullName: fullName.optional(),
    role: userRoleSchema.optional(),
    isActive: z.boolean().optional(),
    assistantManager: z.boolean().optional(),
    /** A new uploaded picture, or null to remove the current one. */
    avatarKey: avatarKeySchema.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Provide at least one field to update",
  });
export type UserUpdate = z.infer<typeof userUpdateSchema>;

/**
 * POST /admin/users/:id/reset-password (no body) emails the user a password reset link (valid for
 * PASSWORD_RESET_TTL_MINUTES) and signs them out everywhere; the administrator never sees or sets
 * the password. 204. 409 `invitation-pending` while the user has not accepted their invitation
 * (send the invitation again instead).
 *
 * POST /admin/users/:id/resend-invite (no body) emails a new invitation link and cancels the
 * earlier one. 200 with the updated AdminUser. 409 `invitation-accepted` once the user has chosen a password; 409
 * `user-inactive` for a deactivated account.
 */
export const STAFF_INVITE_TTL_MINUTES = 60;

/** Where an invited user stands. `null` on AdminUser once the invitation has been accepted. */
export interface AdminUserInvitation {
  /** "pending": the latest link still works. "expired": it has run out; send it again. */
  status: "pending" | "expired";
  sentAt: string;
  expiresAt: string;
}

export const userListQuerySchema = paginationQuerySchema.extend({
  search: optionalText(100),
  role: z.preprocess(emptyToUndefined, userRoleSchema.optional()),
  /** "true" | "false" */
  active: z.preprocess(
    emptyToUndefined,
    z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
  ),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

/** A staff account as seen by an administrator. Never includes secrets. */
export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  /** The account's own role, also while appointed as Assistant Manager. */
  role: UserRole;
  roleLabel: string;
  /** Since when the user is an Assistant Manager; null when they are not. */
  assistantSince: string | null;
  /** Whether "Appoint as Assistant Manager" can be offered for this user. */
  canBeAssistant: boolean;
  /** Short-lived signed URL of the profile picture, or null. */
  avatarUrl: string | null;
  isActive: boolean;
  /** True once the user has set up their authenticator app. */
  mfaEnrolled: boolean;
  /** Set while the account is locked after repeated failed logins. */
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Whether the requesting administrator may open this user's portal (Users → Impersonate). */
  impersonable: boolean;
  /** Set until the user accepts their invitation and chooses a password; such a user cannot sign in. */
  invitation: AdminUserInvitation | null;
}

/** Row of GET /admin/users/:id/sessions. */
export interface AdminUserSession {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
}

/** POST /auth/change-password — any signed-in user changing their own password. */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password").max(PASSWORD_MAX_LENGTH),
    newPassword: newPasswordSchema,
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ["newPassword"],
    message: "Choose a password different from the current one",
  });
export type ChangePassword = z.infer<typeof changePasswordSchema>;
