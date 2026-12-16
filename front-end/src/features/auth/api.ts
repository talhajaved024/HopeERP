import type {
  ChangePassword,
  ForgotPasswordBody,
  InviteAccept,
  InviteCheck,
  InviteStatus,
  LoginBody,
  LoginResponse,
  MfaBody,
  MfaEnrollResponse,
  MfaResponse,
  ResetPasswordBody,
  ResetTokenStatus,
} from "@hope/shared";
import { bffPost } from "@/lib/bff-client";

export const login = (body: LoginBody) => bffPost<LoginResponse>("/auth/login", body);

export const checkInvite = (body: InviteCheck) =>
  bffPost<InviteStatus>("/auth/invite/check", body, { skipAuthRefresh: true });

export const acceptInvite = (body: InviteAccept) =>
  bffPost<LoginResponse>("/auth/invite/accept", body, { skipAuthRefresh: true });

export const enrollMfa = (ticket: string) =>
  bffPost<MfaEnrollResponse>("/auth/mfa/enroll", { ticket });

export const verifyMfa = (body: MfaBody) => bffPost<MfaResponse>("/auth/mfa", body);

export const forgotPassword = (body: ForgotPasswordBody) =>
  bffPost<void>("/auth/forgot-password", body);

export const resetPassword = (body: ResetPasswordBody) =>
  bffPost<void>("/auth/reset-password", body);

/** Whether a reset link is still usable, and until when (422 when it is not). Does not use it up. */
export const checkResetToken = (token: string) =>
  bffPost<ResetTokenStatus>("/auth/reset-password/check", { token });

/** Changes the signed-in user's own password; their other sessions are signed out. */
export const changePassword = (body: ChangePassword) =>
  bffPost<void>("/auth/change-password", body);

export const logout = () => bffPost<void>("/auth/logout");

export const logoutAll = () => bffPost<void>("/auth/logout-all");
