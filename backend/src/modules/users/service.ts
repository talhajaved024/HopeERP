import { randomUUID } from "node:crypto";
import {
  ASSISTANT_MANAGER_ROLE,
  newPasswordSchema,
  PASSWORD_RESET_TTL_MINUTES,
  STAFF_INVITE_TTL_MINUTES,
  type AdminUser,
  type AdminUserInvitation,
  type AdminUserSession,
  type Paginated,
  type UserCreate,
  type UserListQuery,
  type UserRole,
  type UserUpdate,
} from "@hope/shared";
import { getEnv } from "../../config/env";
import { db, type Executor } from "../../db/client";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { enqueue } from "../../jobs/queue";
import { hashPassword, randomToken, sha256 } from "../../lib/crypto";
import { addMinutes, toIso, toIsoOrNull } from "../../lib/dates";
import { isBreachedPassword } from "../../lib/hibp";
import { decodeCursor, toPage } from "../../lib/pagination";
import { forbidden, HttpProblem, notFound, validationFailed } from "../../lib/problem";
import type { EmailJob } from "../receipts/service";
import { getCatalog, type Catalog } from "../lookups/catalog";
import * as authRepo from "../auth/repository";
import { stopMessagesOf } from "../project-messages/service";
import { avatarUrl, publishAvatar, removeAvatar } from "./avatars";
import * as repo from "./repository";
import type { UserRow } from "./repository";

const CURSOR_SCOPE = "users";

/**
 * Who is asking. Super admins are invisible to everyone else: listed only for a super admin,
 * and every other request about one answers 404 as if the account did not exist. Only a super
 * admin may grant or remove the super admin role (the database enforces this too).
 */
export interface Viewer {
  id: string;
  role: string;
  /** May open other users' portals at all (verified session that manages users, not in a view). */
  canImpersonate: boolean;
}

interface ViewerContext extends Viewer {
  catalog: Catalog;
  isSuper: boolean;
}

async function contextOf(viewer: Viewer): Promise<ViewerContext> {
  const catalog = await getCatalog();
  return { ...viewer, catalog, isSuper: catalog.roles.get(viewer.role)?.isSuper ?? false };
}

const roleIsSuper = (ctx: ViewerContext, role: string) => ctx.catalog.roles.get(role)?.isSuper ?? false;
const roleManagesUsers = (ctx: ViewerContext, role: string) =>
  ctx.catalog.roles.get(role)?.permissions.has("users:manage") ?? false;

/** Appointed on top of a role that doesn't manage users already; never one's own account. */
const canBeAssistant = (ctx: ViewerContext, row: UserRow) =>
  row.id !== ctx.id && row.isActive && !roleManagesUsers(ctx, row.role) && !roleIsSuper(ctx, row.role);

/** Mirrors the impersonation rules (impersonations/service.ts), for the Users screen. */
function impersonable(ctx: ViewerContext, row: UserRow): boolean {
  if (!ctx.canImpersonate || row.id === ctx.id || !row.isActive) return false;
  if (ctx.isSuper) return true;
  const seesAll = ctx.catalog.roles.get(ctx.role)?.dataScope === "all";
  return seesAll && !roleManagesUsers(ctx, row.role) && !roleIsSuper(ctx, row.role);
}

/** The latest invitation; null when none was sent; undefined when not looked up yet. */
type InviteSent = { sentAt: string; expiresAt: string } | null | undefined;

/** Where an invited user stands; null once they have chosen a password. */
function invitationOf(row: UserRow, sent: InviteSent): AdminUserInvitation | null {
  if (row.passwordHash !== null) return null;
  // An account without a password and without any invitation (not made by this API) counts as expired.
  const sentAt = sent ? toIso(sent.sentAt) : toIso(row.createdAt);
  const expiresAt = sent ? toIso(sent.expiresAt) : toIso(row.createdAt);
  return { status: new Date(expiresAt) > new Date() ? "pending" : "expired", sentAt, expiresAt };
}

/** Never exposes password hashes or the TOTP secret — only whether MFA is set up. */
async function toAdminUser(row: UserRow, ctx: ViewerContext | null, invite?: InviteSent): Promise<AdminUser> {
  if (row.passwordHash === null && invite === undefined) {
    invite = (await authRepo.latestInvites(db, [row.id])).get(row.id) ?? null;
  }
  const lockedUntil = toIsoOrNull(row.lockedUntil);
  const catalog = ctx?.catalog ?? (await getCatalog());
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    role: row.role,
    roleLabel: catalog.roles.get(row.role)?.label ?? row.role,
    assistantSince: toIsoOrNull(row.assistantSince),
    canBeAssistant: ctx ? canBeAssistant(ctx, row) : false,
    avatarUrl: await avatarUrl(row.avatarKey),
    isActive: row.isActive,
    mfaEnrolled: row.totpSecretEnc !== null,
    lockedUntil: lockedUntil !== null && new Date(lockedUntil) > new Date() ? lockedUntil : null,
    lastLoginAt: toIsoOrNull(row.lastLoginAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    impersonable: ctx ? impersonable(ctx, row) : false,
    invitation: invitationOf(row, invite),
  };
}

/** A super admin's account does not exist for anyone else. */
function assertVisible(ctx: ViewerContext, row: UserRow | undefined): UserRow {
  if (!row || (roleIsSuper(ctx, row.role) && !ctx.isSuper)) throw notFound("User");
  return row;
}

/** The role exists and the viewer may assign it (the super admin role only by a super admin). */
function assertAssignable(ctx: ViewerContext, role: string): void {
  const info = ctx.catalog.roles.get(role);
  if (!info || info.code === ASSISTANT_MANAGER_ROLE || (info.isSuper && !ctx.isSuper)) throw validationFailed([{ path: "role", message: "Choose a role" }]);
}

/** Password policy shared by create, admin reset and self-service change. */
export async function assertAcceptablePassword(password: string, path = "password"): Promise<void> {
  const parsed = newPasswordSchema.safeParse(password);
  if (!parsed.success) {
    throw validationFailed([
      { path, message: parsed.error.issues[0]?.message ?? "Invalid password" },
    ]);
  }
  if (await isBreachedPassword(password)) {
    throw validationFailed([
      { path, message: "This password has appeared in a data breach. Choose a different one." },
    ]);
  }
}

export interface NewUser {
  email: string;
  fullName: string;
  role: UserRole;
  /** Set by the seed script and tests. Staff added through the API are invited instead (null). */
  password: string | null;
}

/**
 * Creates a staff account (also used by the seed script, with the system actor). A duplicate
 * email surfaces as 409 (unique index `users_email_key`); an unknown role as 409 from the
 * foreign key; the super admin role only if the actor is one, or to bootstrap the first.
 */
export async function createUser(input: NewUser, actor: Actor): Promise<AdminUser> {
  if (input.password !== null) await assertAcceptablePassword(input.password);
  const passwordHash = input.password === null ? null : await hashPassword(input.password);
  return toAdminUser(await withAuditTx(actor, (tx) => insertUser(tx, input, passwordHash)), null);
}

/** The password must already have passed assertAcceptablePassword. */
function insertUser(
  tx: Executor,
  input: Omit<NewUser, "password"> & { id?: string; avatarKey?: string | null },
  passwordHash: string | null,
): Promise<UserRow> {
  return repo.insert(tx, {
    ...(input.id ? { id: input.id } : {}),
    ...(input.avatarKey ? { avatarKey: input.avatarKey } : {}),
    email: input.email.trim().toLowerCase(),
    fullName: input.fullName,
    role: input.role,
    passwordHash,
  });
}

/** Queues one email. Called after the transaction that stored its token has committed. */
function sendMail(to: string, subject: string, text: string): Promise<string> {
  // The payload holds a single-use link, so the job is dropped once it has been sent.
  return enqueue<EmailJob>("email", { kind: "plain", to, subject, text }, { ownerId: null, discardOnComplete: true });
}

/** Stores a new invitation token for the user (cancelling earlier ones) and returns its link. */
async function newInvitation(tx: Executor, userId: string): Promise<{ link: string; sentAt: string; expiresAt: string }> {
  await authRepo.consumeResetTokens(tx, userId);
  const token = randomToken();
  const now = new Date();
  const expiresAt = addMinutes(now, STAFF_INVITE_TTL_MINUTES);
  await authRepo.insertResetToken(tx, userId, sha256(token), expiresAt, "invite");
  return {
    link: `${getEnv().portalUrl}/accept-invite?token=${encodeURIComponent(token)}`,
    sentAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
}

function invitationText(user: UserRow, inviter: string, roleLabel: string, link: string): string {
  const org = getEnv().org.name;
  return (
    `Hello ${user.fullName},\n\n` +
    `${inviter} has invited you to the ${org} staff portal as ${roleLabel}.\n\n` +
    `Use the link below to choose your password. It works once and expires in ${STAFF_INVITE_TTL_MINUTES} minutes. ` +
    `You will then set up two-step verification with an authenticator app on your phone.\n\n${link}\n\n` +
    `Your sign-in email is ${user.email}. If the link has expired, ask ${inviter} to send the invitation again.\n\n` +
    `If you were not expecting this, you can ignore this email.`
  );
}

async function nameOf(id: string): Promise<string> {
  return (await repo.findById(db, id))?.fullName ?? getEnv().org.name;
}

/**
 * Invites a staff member (owner's decision, 16 Dec 2026): the account is created without a
 * password and the person chooses one from the emailed link (STAFF_INVITE_TTL_MINUTES). Any role
 * with `users:manage` may invite; only a super admin may give the super admin role.
 */
export async function createUserByAdmin(input: UserCreate, actor: Actor & { id: string }, viewer: Viewer): Promise<AdminUser> {
  const ctx = await contextOf(viewer);
  assertAssignable(ctx, input.role);
  // The id is chosen first so the picture can be stored under it before the row exists.
  const id = randomUUID();
  const avatarKey = input.avatarKey ? await publishAvatar(id, input.avatarKey) : null;
  let created: { row: UserRow; invite: Awaited<ReturnType<typeof newInvitation>> };
  try {
    created = await withAuditTx(actor, async (tx) => {
      const row = await insertUser(tx, { ...input, id, avatarKey }, null);
      const invite = await newInvitation(tx, row.id);
      await audit(tx, { action: "USER_INVITED", actorId: actor.id, ip: actor.ip, tableName: "users", recordId: row.id, data: { role: row.role } });
      return { row, invite };
    });
  } catch (err) {
    await removeAvatar(avatarKey);
    throw err;
  }
  const roleLabel = ctx.catalog.roles.get(created.row.role)?.label ?? created.row.role;
  await sendMail(
    created.row.email,
    `You're invited to the ${getEnv().org.name} staff portal`,
    invitationText(created.row, await nameOf(actor.id), roleLabel, created.invite.link),
  );
  return toAdminUser(created.row, ctx, created.invite);
}

const conflictWith = (slug: string, title: string, detail: string) => new HttpProblem({ status: 409, slug, title, detail });

/** A new invitation link for a user who has not chosen a password yet; the earlier link stops working. */
export async function resendInvitation(id: string, actor: Actor & { id: string }, viewer: Viewer): Promise<AdminUser> {
  const ctx = await contextOf(viewer);
  const { row, invite } = await withAuditTx(actor, async (tx) => {
    const current = assertVisible(ctx, await repo.lockById(tx, id));
    if (current.passwordHash !== null) {
      throw conflictWith("invitation-accepted", "Invitation already accepted", "This user has already set their password. Send a password reset email instead.");
    }
    if (!current.isActive) {
      throw conflictWith("user-inactive", "Account deactivated", "This account is deactivated. Activate it before sending the invitation again.");
    }
    const invite = await newInvitation(tx, id);
    await audit(tx, { action: "USER_INVITE_RESENT", actorId: actor.id, ip: actor.ip, tableName: "users", recordId: id });
    return { row: current, invite };
  });
  const roleLabel = ctx.catalog.roles.get(row.role)?.label ?? row.role;
  await sendMail(
    row.email,
    `Your invitation to the ${getEnv().org.name} staff portal`,
    invitationText(row, await nameOf(actor.id), roleLabel, invite.link),
  );
  return toAdminUser(row, ctx, invite);
}

export async function listUsers(query: UserListQuery, viewer: Viewer): Promise<Paginated<AdminUser>> {
  const ctx = await contextOf(viewer);
  // Same answer for an unknown role and for the super admin role when the viewer is not one.
  if (query.role !== undefined) assertAssignable(ctx, query.role);
  const rows = await repo.list(db, query, decodeCursor(CURSOR_SCOPE, query.cursor), { includeSuper: ctx.isSuper });
  const page = toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.createdAt, r.id], (r) => r);
  const invites = await authRepo.latestInvites(db, page.data.filter((r) => r.passwordHash === null).map((r) => r.id));
  return { ...page, data: await Promise.all(page.data.map((r) => toAdminUser(r, ctx, invites.get(r.id) ?? null))) };
}

export async function getUser(id: string, viewer: Viewer): Promise<AdminUser> {
  const ctx = await contextOf(viewer);
  return toAdminUser(assertVisible(ctx, await repo.findById(db, id)), ctx);
}

/**
 * Users cannot change their own role or deactivate themselves (docs/02-backend.md §6), which
 * also guarantees at least one active super admin always remains. A role change or
 * deactivation revokes the user's sessions so the old role cannot be refreshed. A new picture
 * replaces the old one; `avatarKey: null` removes it.
 *
 * Assistant Manager (owner's decision, 23 Dec 2026): an appointment beside the user's own role. It ends when
 * it is removed, when the account is deactivated, or when the user gets a role that manages users anyway.
 */
export async function updateUser(
  id: string,
  patch: UserUpdate,
  actor: Actor & { id: string },
  viewer: Viewer,
): Promise<AdminUser> {
  const ctx = await contextOf(viewer);
  const before = assertVisible(ctx, await repo.findById(db, id));
  if (patch.role !== undefined) assertAssignable(ctx, patch.role);
  const newAvatar = patch.avatarKey ? await publishAvatar(id, patch.avatarKey) : undefined;

  let updated: UserRow;
  try {
    updated = await withAuditTx(actor, async (tx) => {
      const current = assertVisible(ctx, await repo.lockById(tx, id));
      const roleChanges = patch.role !== undefined && patch.role !== current.role;
      const activeChanges = patch.isActive !== undefined && patch.isActive !== current.isActive;
      if (id === actor.id && roleChanges) throw forbidden("You cannot change your own role");
      if (id === actor.id && activeChanges) throw forbidden("You cannot deactivate your own account");

      const wasAssistant = current.assistantSince !== null;
      if (id === actor.id && patch.assistantManager !== undefined) throw forbidden("You cannot appoint yourself as Assistant Manager");
      const after = { ...current, role: patch.role ?? current.role, isActive: patch.isActive ?? current.isActive };
      if (patch.assistantManager && !canBeAssistant(ctx, after)) {
        throw validationFailed([
          {
            path: "assistantManager",
            message: after.isActive ? "This user's role already manages staff accounts" : "Activate this account before appointing the user",
          },
        ]);
      }
      const assistant = (patch.assistantManager ?? wasAssistant) && canBeAssistant(ctx, after);
      const assistantChanges = assistant !== wasAssistant;

      const row = await repo.update(tx, id, {
        ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
        ...(patch.role !== undefined ? { role: patch.role } : {}),
        ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
        ...(patch.avatarKey !== undefined ? { avatarKey: newAvatar ?? null } : {}),
        ...(assistantChanges ? { assistant } : {}),
      });
      if (assistantChanges) {
        await audit(tx, {
          action: assistant ? "ASSISTANT_APPOINTED" : "ASSISTANT_REMOVED",
          actorId: actor.id,
          ip: actor.ip,
          tableName: "users",
          recordId: id,
          data: { role: row.role },
        });
      }
      if (roleChanges || assistantChanges || (activeChanges && patch.isActive === false)) {
        await authRepo.revokeAllForUser(tx, id);
      }
      if (activeChanges && patch.isActive === false) await stopMessagesOf(tx, id, actor);
      return row;
    });
  } catch (err) {
    await removeAvatar(newAvatar ?? null);
    throw err;
  }
  if (patch.avatarKey !== undefined && before.avatarKey !== updated.avatarKey) await removeAvatar(before.avatarKey);
  return toAdminUser(updated, ctx);
}

/**
 * Emails the user a password reset link and signs them out everywhere (owner's decision,
 * 16 Dec 2026: no administrator sets or sees a staff member's password). The current password
 * keeps working until the link is used; the lockout is cleared when it is.
 *
 * On one's own account (owner, 16 Dec 2026: an administrator can send the link to their own
 * email) nobody is signed out now, so the request doesn't end the session it came from; using
 * the link still signs out every device, as any reset does. It grants nothing new: anyone can
 * already email themselves a link with "Forgot password?".
 */
export async function resetUserPassword(id: string, actor: Actor & { id: string }, viewer: Viewer): Promise<void> {
  const ctx = await contextOf(viewer);
  const token = randomToken();
  const self = id === actor.id;
  const user = await withAuditTx(actor, async (tx) => {
    const current = assertVisible(ctx, await repo.lockById(tx, id));
    if (current.passwordHash === null) {
      throw conflictWith("invitation-pending", "Invitation not accepted yet", "This user has not accepted their invitation yet. Send the invitation again instead.");
    }
    if (!current.isActive) {
      throw conflictWith("user-inactive", "Account deactivated", "This account is deactivated. Activate it before resetting the password.");
    }
    await authRepo.consumeResetTokens(tx, id);
    await authRepo.insertResetToken(tx, id, sha256(token), addMinutes(new Date(), PASSWORD_RESET_TTL_MINUTES));
    if (!self) await authRepo.revokeAllForUser(tx, id);
    await audit(tx, { action: "USER_PASSWORD_RESET_LINK_SENT", actorId: actor.id, ip: actor.ip, tableName: "users", recordId: id });
    return current;
  });
  const link = `${getEnv().portalUrl}/reset-password?token=${encodeURIComponent(token)}`;
  await sendMail(
    user.email,
    `Reset your ${getEnv().org.name} staff portal password`,
    `Hello ${user.fullName},\n\n` +
      (self
        ? `You asked for a link to change your password. You are still signed in; choosing a new password signs you out on every device. `
        : `${await nameOf(actor.id)} has asked for your password to be reset, and you have been signed out. `) +
      `Use the link below to choose a new password. It works once and expires in ${PASSWORD_RESET_TTL_MINUTES} minutes.\n\n` +
      `${link}\n\nIf the link has expired, use "Forgot password?" on the sign-in page.` +
      (self ? `\n\nIf you didn't ask for this, ignore this email: your password stays as it is.` : ``),
  );
}

/** Removes the authenticator so the user enrols again at next sign-in (e.g. lost phone). */
export async function resetUserMfa(id: string, actor: Actor & { id: string }, viewer: Viewer): Promise<void> {
  const ctx = await contextOf(viewer);
  await withAuditTx(actor, async (tx) => {
    assertVisible(ctx, await repo.lockById(tx, id));
    await repo.clearMfa(tx, id);
    await authRepo.revokeAllForUser(tx, id);
    await audit(tx, {
      action: "USER_MFA_RESET",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "users",
      recordId: id,
    });
  });
}

export async function listUserSessions(id: string, viewer: Viewer): Promise<AdminUserSession[]> {
  const ctx = await contextOf(viewer);
  assertVisible(ctx, await repo.findById(db, id));
  const rows = await authRepo.listActiveSessions(db, id);
  return rows.map((s) => ({
    id: s.id,
    userAgent: s.userAgent,
    ipAddress: s.ipAddress,
    createdAt: toIso(s.createdAt),
    expiresAt: toIso(s.expiresAt),
  }));
}

export async function revokeUserSessions(id: string, actor: Actor & { id: string }, viewer: Viewer): Promise<void> {
  const ctx = await contextOf(viewer);
  await withAuditTx(actor, async (tx) => {
    assertVisible(ctx, await repo.lockById(tx, id));
    await authRepo.revokeAllForUser(tx, id);
    await audit(tx, {
      action: "USER_SESSIONS_REVOKED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "users",
      recordId: id,
    });
  });
}
