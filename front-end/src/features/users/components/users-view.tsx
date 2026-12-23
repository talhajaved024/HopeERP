"use client";

import { bffPost } from "@/lib/bff-client";
import { useState, useSyncExternalStore } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  CircleCheck,
  CircleSlash,
  KeyRound,
  Lock,
  Mail,
  LogOut,
  MonitorSmartphone,
  MoreHorizontal,
  Pencil,
  Search,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  UserCog,
  UserPlus,
  UserX,
  X,
} from "lucide-react";
import { useQueryStates } from "nuqs";
import type { AdminUser } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { Pager } from "@/components/pager";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useReadOnly, useSession } from "@/components/shell/session-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PagerSkeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { formatDateTime } from "@/lib/format";
import { useDebouncedCallback } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { normalizeUserFilters } from "@/features/users/api";
import { EditUserSheet } from "@/features/lazy-forms";
import { NewUserSheet } from "@/features/lazy-forms";
import { ResetPasswordDialog } from "@/features/lazy-forms";
import { UserSessionsDialog } from "@/features/users/components/user-sessions-dialog";
import {
  useResendInvite,
  useResetUserMfa,
  useRevokeUserSessions,
  useUpdateUser,
  useUserPage,
} from "@/features/users/hooks/use-users";
import { accountStatus } from "@/features/users/roles";
import { useLookups } from "@/components/shell/lookups-context";
import { UserAvatar } from "@/components/ui/user-avatar";
import { userSearchParams } from "@/features/users/search-params";

const SEARCH_DEBOUNCE_MS = 250;

// The server can paint the buttons before Radix and the sheet have event handlers.
// React switches from the server snapshot to the client snapshot after hydration.
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

type ActionType =
  "edit" | "reset-password" | "reset-mfa" | "revoke" | "sessions" | "deactivate" | "reactivate" | "appoint" | "remove-assistant";
interface Action {
  type: ActionType;
  user: AdminUser;
}

/** Colour + icon + label, never colour alone. */
export function AccountStatusBadge({ user, now }: { user: AdminUser; now: number }) {
  const status = accountStatus(user, now);
  if (user.invitation) {
    const { status, expiresAt } = user.invitation;
    return (
      <span className="inline-flex flex-wrap gap-1">
        <Badge
          tone={status === "pending" ? "neutral" : "warning"}
          // Format after hydration in the browser's time zone, regardless of the server's zone.
          ref={(node) => {
            if (node) node.title = "Invitation expiry: " + new Date(expiresAt).toLocaleString();
          }}
        >
          <Mail aria-hidden="true" />
          {status === "pending" ? "Invited" : "Invitation expired"}
        </Badge>
        {!user.isActive && <Badge tone="neutral">Inactive</Badge>}
      </span>
    );
  }
  if (status === "inactive") {
    return (
      <Badge tone="neutral">
        <CircleSlash aria-hidden="true" />
        Inactive
      </Badge>
    );
  }
  if (status === "locked") {
    return (
      <Badge tone="warning" title={`Locked until ${formatDateTime(user.lockedUntil)}`}>
        <Lock aria-hidden="true" />
        Locked
      </Badge>
    );
  }
  return (
    <Badge tone="success">
      <CircleCheck aria-hidden="true" />
      Active
    </Badge>
  );
}

function MfaBadge({ enrolled }: { enrolled: boolean }) {
  return enrolled ? (
    <Badge tone="success">
      <ShieldCheck aria-hidden="true" />
      Set up
    </Badge>
  ) : (
    <Badge tone="neutral">
      <ShieldOff aria-hidden="true" />
      Not set up
    </Badge>
  );
}

async function startImpersonation(id: string) {
  const tab = window.open("about:blank", "_blank");
  if (!tab) {
    toast.error("Allow pop-ups to open the user view.");
    return;
  }
  tab.opener = null;
  try {
    const grant = await bffPost<{ id: string }>(`/admin/users/${id}/impersonate`);
    tab.location.replace(`/view-as/${grant.id}/dashboard`);
  } catch (error) {
    tab.close();
    toastProblem(error, "Could not start impersonation");
  }
}

function buildColumns(
  currentUserId: string,
  resend: (user: AdminUser) => void,
  sending: boolean,
  ready: boolean,
  now: number,
  run: (action: Action) => void,
): ColumnDef<AdminUser>[] {
  return [
    {
      id: "user",
      header: "User",
      cell: ({ row }) => (
        <div className="flex min-w-44 items-center gap-3">
          <UserAvatar name={row.original.fullName} url={row.original.avatarUrl} />
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-medium">
              <span className="truncate">{row.original.fullName}</span>
              {row.original.id === currentUserId ? <Badge tone="primary">You</Badge> : null}
            </p>
            <p className="truncate text-xs text-muted">{row.original.email}</p>
          </div>
        </div>
      ),
    },
    {
      id: "role",
      header: "Role",
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone="neutral">
            <UserCog aria-hidden="true" />
            {row.original.roleLabel}
          </Badge>
          {row.original.assistantSince && (
            <Badge tone="primary">
              <ShieldCheck aria-hidden="true" />
              Assistant Manager
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) => <AccountStatusBadge user={row.original} now={now} />,
    },
    {
      id: "mfa",
      header: "Two-step verification",
      meta: { className: "hidden md:table-cell" },
      cell: ({ row }) => <MfaBadge enrolled={row.original.mfaEnrolled} />,
    },
    {
      id: "lastLogin",
      header: "Last sign-in",
      meta: { className: "hidden lg:table-cell" },
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-muted">
          {row.original.lastLoginAt ? formatDateTime(row.original.lastLoginAt) : "Never"}
        </span>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "end", className: "w-12" },
      cell: ({ row }) => {
        const user = row.original;
        const isSelf = user.id === currentUserId;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild disabled={!ready}>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.fullName}`}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-72">
              {!user.invitation && user.impersonable && (
                <DropdownMenuItem onSelect={() => void startImpersonation(user.id)}>
                  Impersonate
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => run({ type: "edit", user })}>
                <Pencil aria-hidden="true" />
                Edit
              </DropdownMenuItem>
              {!isSelf && (user.assistantSince || user.canBeAssistant) && (
                <DropdownMenuItem onSelect={() => run({ type: user.assistantSince ? "remove-assistant" : "appoint", user })}>
                  <UserCog aria-hidden="true" />
                  {user.assistantSince ? "Remove as Assistant Manager" : "Appoint as Assistant Manager"}
                </DropdownMenuItem>
              )}
              {user.invitation ? (
                user.isActive && (
                  <DropdownMenuItem disabled={sending} onSelect={() => resend(user)}>
                    <Mail aria-hidden="true" />
                    Resend invitation
                  </DropdownMenuItem>
                )
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => run({ type: "sessions", user })}>
                    <MonitorSmartphone aria-hidden="true" />
                    Sessions
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {user.isActive && (
                    <DropdownMenuItem onSelect={() => run({ type: "reset-password", user })}>
                      <KeyRound aria-hidden="true" />
                      Send password reset email
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    disabled={!user.mfaEnrolled}
                    onSelect={() => run({ type: "reset-mfa", user })}
                  >
                    <ShieldOff aria-hidden="true" />
                    Reset two-step verification
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run({ type: "revoke", user })}>
                    <LogOut aria-hidden="true" />
                    Sign out everywhere
                  </DropdownMenuItem>
                </>
              )}
              {isSelf ? null : (
                <>
                  <DropdownMenuSeparator />
                  {user.isActive ? (
                    <DropdownMenuItem
                      tone="danger"
                      onSelect={() => run({ type: "deactivate", user })}
                    >
                      <UserX aria-hidden="true" />
                      Deactivate
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => run({ type: "reactivate", user })}>
                      <UserCheck aria-hidden="true" />
                      Reactivate
                    </DropdownMenuItem>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];
}

interface ConfirmCopy {
  title: string;
  description: string;
  label: string;
  destructive: boolean;
  success: string;
  failure: string;
}

function confirmCopy(action: Action, isSelf: boolean): ConfirmCopy | null {
  const name = action.user.fullName;
  switch (action.type) {
    case "appoint":
      return {
        title: `Make ${name} an Assistant Manager?`,
        description: `They will see all donors and donations and can do what Manager Operations does, except manage staff accounts. They keep their own role, ${action.user.roleLabel}, and are signed out now so the change applies.`,
        label: "Appoint",
        destructive: false,
        success: "Assistant Manager appointed",
        failure: "Couldn't appoint the Assistant Manager",
      };
    case "remove-assistant":
      return {
        title: `Remove ${name} as Assistant Manager?`,
        description: `They go back to their own role, ${action.user.roleLabel}, and are signed out now.`,
        label: "Remove",
        destructive: true,
        success: "Assistant Manager appointment ended",
        failure: "Couldn't end the appointment",
      };
    case "reset-mfa":
      return {
        title: `Reset two-step verification for ${name}?`,
        description: `Their authenticator app and recovery codes stop working and they are signed out everywhere. They set up two-step verification again at the next sign-in.${isSelf ? " This is your own account: you will be signed out now." : ""}`,
        label: "Reset two-step verification",
        destructive: true,
        success: "Two-step verification reset",
        failure: "Couldn't reset two-step verification",
      };
    case "revoke":
      return {
        title: `Sign ${name} out everywhere?`,
        description: isSelf
          ? "This ends your sessions on every device and browser, including this one. You will need to sign in again."
          : "This ends their sessions on every device and browser. They can sign in again with their password.",
        label: "Sign out everywhere",
        destructive: true,
        success: "Signed out everywhere",
        failure: "Couldn't end the sessions",
      };
    case "deactivate":
      return {
        title: `Deactivate ${name}?`,
        description: (action.user.invitation
          ? "Their invitation link will stop working."
          : "They will be signed out everywhere and will not be able to sign in until the account is reactivated. Their past activity stays in the audit log.")
          + (action.user.assistantSince ? " Their appointment as Assistant Manager ends." : ""),
        label: "Deactivate user",
        destructive: true,
        success: "User deactivated",
        failure: "Couldn't deactivate the user",
      };
    case "reactivate":
      return {
        title: `Reactivate ${name}?`,
        description: action.user.invitation
          ? "After reactivation, resend the invitation so they can choose a password."
          : "They will be able to sign in again with their existing password and role.",
        label: "Reactivate user",
        destructive: false,
        success: "User reactivated",
        failure: "Couldn't reactivate the user",
      };
    default:
      return null;
  }
}

export function UsersView() {
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const { user: me } = useSession();
  const readOnly = useReadOnly();
  const { roles } = useLookups();
  const invite = useResendInvite();
  const resend = (user: AdminUser) => invite.mutate(user.id, {
    onSuccess: (updated) => toast.success(`A new invitation was sent to ${updated.email}`),
    onError: (error) => toastProblem(error, "Couldn't resend the invitation"),
  });
  const [params, setParams] = useQueryStates(userSearchParams, {
    shallow: true,
    history: "replace",
  });
  const filters = normalizeUserFilters({
    search: params.q,
    role: params.role,
    status: params.status,
  });
  const status =
    filters.active === "true" ? "active" : filters.active === "false" ? "inactive" : "";

  const [draft, setDraft] = useState(params.q);
  const commitSearch = useDebouncedCallback(
    (value: string) => void setParams({ q: value || null }),
    SEARCH_DEBOUNCE_MS,
  );
  const hasFilters = Boolean(draft || filters.role || filters.active);

  // Snapshot of "now" for the Locked badge; taken once so rendering stays pure.
  const [now] = useState(() => Date.now());
  const [action, setAction] = useState<Action | null>(null);
  const [appointmentError, setAppointmentError] = useState("");
  const close = () => {
    setAction(null);
    setAppointmentError("");
  };
  const createOpen = !readOnly && params.new;
  const setCreateOpen = (open: boolean) => void setParams({ new: open ? true : null });

  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const query = useUserPage(filters, pager.cursor);
  const users = query.data?.data ?? [];
  const columns = buildColumns(me.id, resend, invite.isPending, ready, now, setAction).filter(
    (column) => !readOnly || column.id !== "actions",
  );
  const turningPage = query.isFetching && query.isPlaceholderData;
  const refreshing = query.isFetching && !query.isPending && !query.isPlaceholderData;

  const update = useUpdateUser();
  const resetMfa = useResetUserMfa();
  const revoke = useRevokeUserSessions();
  const confirming = action ? confirmCopy(action, action.user.id === me.id) : null;
  const confirmBusy = update.isPending || resetMfa.isPending || revoke.isPending;

  const runConfirmed = async () => {
    if (!action || !confirming) return;
    const { type, user } = action;
    const appointment = type === "appoint" || type === "remove-assistant";
    setAppointmentError("");
    try {
      if (type === "reset-mfa") await resetMfa.mutateAsync(user.id);
      else if (type === "revoke") await revoke.mutateAsync(user.id);
      else if (appointment) await update.mutateAsync({ id: user.id, body: { assistantManager: type === "appoint" } });
      else await update.mutateAsync({ id: user.id, body: { isActive: type === "reactivate" } });
      toast.success(confirming.success, { description: user.fullName });
      close();
    } catch (error) {
      if (appointment && isApiError(error) && error.status === 422) {
        const field = error.problem.errors?.find(({ path }) => path === "assistantManager" || path === "body.assistantManager");
        setAppointmentError(field?.message ?? error.message);
        return;
      }
      toastProblem(error, confirming.failure);
      close();
    }
  };

  return (
    <>
      <PageHeader
        title="Users"
        description="Staff accounts, roles and sign-in security."
        actions={
          <Button hidden={readOnly} disabled={!ready} onClick={() => setCreateOpen(true)}>
            <UserPlus aria-hidden="true" />
            Invite user
          </Button>
        }
      />

      <Card>
        <div
          className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
          role="search"
          aria-label="Filter users"
        >
          <div className="relative min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                commitSearch(event.target.value);
              }}
              placeholder="Search by name or email"
              aria-label="Search users"
              maxLength={100}
              className="ps-9"
            />
          </div>
          <div className="w-full sm:w-44">
            <Select
              aria-label="Filter by role"
              value={filters.role}
              onChange={(event) => void setParams({ role: event.target.value || null })}
            >
              <option value="">All roles</option>
              {roles.map((role) => (
                <option key={role.code} value={role.code}>
                  {role.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-40">
            <Select
              aria-label="Filter by status"
              value={status}
              onChange={(event) => void setParams({ status: event.target.value || null })}
            >
              <option value="">Any status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </div>
          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft("");
                void setParams({ q: null, role: null, status: null });
              }}
            >
              <X aria-hidden="true" />
              Clear
            </Button>
          ) : null}
        </div>

        <div
          className={cn("transition-opacity", refreshing && "opacity-60")}
          aria-busy={query.isFetching}
        >
          {query.isError ? (
            <QueryError error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <>
              <DataTable
                loading={query.isPending || query.isPlaceholderData}
                columns={columns}
                data={users}
                getRowId={(user) => user.id}
                caption="Users"
                empty={
                  pager.hasPrevious ? null : (
                    <EmptyState
                      icon={UserCog}
                      title={hasFilters ? "No users match these filters" : "No users yet"}
                      description={
                        hasFilters ? "Try a different search, or clear the filters." : undefined
                      }
                    />
                  )
                }
              />
              {query.isPending ? (
                <PagerSkeleton />
              ) : (
                <Pager
                  pager={pager}
                  count={users.length}
                  pageSize={GRID_PAGE_SIZE}
                  nextCursor={query.data?.nextCursor ?? null}
                  noun="user"
                  loading={turningPage}
                />
              )}
            </>
          )}
        </div>
      </Card>

      <NewUserSheet open={createOpen} onOpenChange={setCreateOpen} />
      <EditUserSheet
        user={action?.type === "edit" ? action.user : null}
        isSelf={action?.user.id === me.id}
        onOpenChange={(open) => !open && close()}
      />
      <ResetPasswordDialog
        isSelf={action?.user.id === me.id}
        user={action?.type === "reset-password" ? action.user : null}
        onOpenChange={(open) => !open && close()}
      />
      <UserSessionsDialog
        user={action?.type === "sessions" ? action.user : null}
        onOpenChange={(open) => !open && close()}
        onRevokeAll={(user) => setAction({ type: "revoke", user })}
      />
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && close()}
        title={confirming?.title ?? ""}
        description={<>
          {confirming?.description}
          {appointmentError && <span role="alert" className="mt-2 block font-medium text-fg">{appointmentError}</span>}
        </>}
        confirmLabel={confirming?.label ?? "Confirm"}
        destructive={confirming?.destructive ?? false}
        loading={confirmBusy}
        onConfirm={() => void runConfirmed()}
      />
    </>
  );
}
