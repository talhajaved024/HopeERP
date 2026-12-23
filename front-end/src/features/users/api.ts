import {
  ASSISTANT_MANAGER_ROLE,
  AVATAR_MAX_BYTES,
  IMAGE_MIME_TYPES,
  type AdminUser,
  type AvatarPresigned,
  type AdminUserSession,
  type Paginated,
  type UserCreate,
  type UserRole,
  type UserUpdate,
} from "@hope/shared";
import { bffGet, bffPatch, bffPost } from "@/lib/bff-client";
import { isLookupCode, toQueryString } from "@/lib/utils";

export const USERS_PAGE_SIZE = 50;

export interface UserFilters {
  search: string;
  role: UserRole | "";
  /** "true" = active only, "false" = inactive only, "" = everyone. */
  active: "true" | "false" | "";
}

export function isUserRole(value: string): value is UserRole {
  return value !== ASSISTANT_MANAGER_ROLE && isLookupCode(value);
}

/** What the picture picker offers; the API checks the bytes again. */
export const AVATAR_ACCEPT = IMAGE_MIME_TYPES.join(",");

export function validateAvatar(file: File): string | null {
  if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type))
    return "Use a JPEG, PNG or WebP picture.";
  if (file.size >= AVATAR_MAX_BYTES) return "The picture must be smaller than 5 MB.";
  return null;
}

/**
 * presign → PUT straight to object storage (the file never passes through the portal or the API).
 * Returns the upload key to send as `avatarKey` when saving the user.
 */
export async function uploadAvatar(file: File): Promise<string> {
  const problem = validateAvatar(file);
  if (problem) throw new Error(problem);
  const presigned = await bffPost<AvatarPresigned>("/admin/users/avatar-uploads", {
    mimeType: file.type,
    bytes: file.size,
  });
  let put: Response;
  try {
    put = await fetch(presigned.uploadUrl, {
      method: "PUT",
      body: file,
      headers: { "content-type": file.type },
      // Storage is another origin: no cookies, no referrer.
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw new Error(
      "File storage could not be reached, so the picture was not uploaded. Try again shortly.",
    );
  }
  if (!put.ok) throw new Error(`The picture could not be uploaded (${put.status}).`);
  return presigned.key;
}

/** Same normalisation on server and client, so the hydrated query key matches. */
export function normalizeUserFilters(input: {
  search?: string;
  role?: string;
  status?: string;
}): UserFilters {
  const role = input.role ?? "";
  return {
    search: (input.search ?? "").trim().slice(0, 100),
    role: isUserRole(role) ? role : "",
    active: input.status === "active" ? "true" : input.status === "inactive" ? "false" : "",
  };
}

export const userKeys = {
  all: ["admin-users"] as const,
  lists: () => ["admin-users", "list"] as const,
  list: (filters: UserFilters) => ["admin-users", "list", filters] as const,
  /** One grid page: the filters and the page's cursor (empty on the first page). */
  page: (filters: UserFilters, cursor: string | null) =>
    ["admin-users", "list", filters, "page", cursor ?? ""] as const,
  sessions: (id: string) => ["admin-users", "sessions", id] as const,
};

const userPath = (id: string) => `/admin/users/${encodeURIComponent(id)}`;

/** API paths — shared by the server prefetch (`apiFetch`) and the browser (`/bff`). */
export const userPaths = {
  list: (filters: UserFilters, cursor?: string | null, limit: number = USERS_PAGE_SIZE) =>
    `/admin/users${toQueryString({ ...filters, limit, cursor })}`,
  detail: userPath,
  sessions: (id: string) => `${userPath(id)}/sessions`,
};

export const fetchUsers = (
  filters: UserFilters,
  cursor: string | null,
  signal?: AbortSignal,
  limit?: number,
) => bffGet<Paginated<AdminUser>>(userPaths.list(filters, cursor, limit), signal);

export const createUser = (body: UserCreate) => bffPost<AdminUser>("/admin/users", body);

export const updateUser = (id: string, body: UserUpdate) => bffPatch<AdminUser>(userPath(id), body);

export const resetUserPassword = (id: string) => bffPost<void>(`${userPath(id)}/reset-password`);

export const resendInvite = (id: string) => bffPost<AdminUser>(`${userPath(id)}/resend-invite`);

export const resetUserMfa = (id: string) => bffPost<void>(`${userPath(id)}/reset-mfa`);

export const fetchUserSessions = (id: string, signal?: AbortSignal) =>
  bffGet<{ data: AdminUserSession[] }>(userPaths.sessions(id), signal);

export const revokeUserSessions = (id: string) => bffPost<void>(`${userPath(id)}/revoke-sessions`);
