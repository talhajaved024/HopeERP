"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { chunkFallback } from "@/components/app-update";
import { ChevronDown, Eye, Keyboard, KeyRound, LogOut, MonitorSmartphone, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { UserAvatar } from "@/components/ui/user-avatar";
import { browserNavigation } from "@/lib/bff-client";
import { isApiError } from "@/lib/problem";
import { getQueryClient } from "@/lib/query-client";
import { logout, logoutAll } from "@/features/auth/api";
const ChangePasswordDialog = dynamic(
  () => import("@/features/auth/components/change-password-dialog").then((m) => m.ChangePasswordDialog).catch(chunkFallback),
  { ssr: false },
);
import { endImpersonation } from "@/components/shell/impersonation-shell";
import { useSession } from "@/components/shell/session-context";
import { useShellUi } from "@/components/shell/ui-store";

export function UserMenu() {
  const { user, viewAs } = useSession();
  const setShortcutsOpen = useShellUi((s) => s.setShortcutsOpen);
  const [confirmAll, setConfirmAll] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  // The form (and the validation code it needs) is fetched the first time it is opened.
  const [passwordUsed, setPasswordUsed] = useState(false);
  if (passwordOpen && !passwordUsed) setPasswordUsed(true);
  const [busy, setBusy] = useState(false);

  const signOut = async (everywhere: boolean) => {
    setBusy(true);
    try {
      await (everywhere ? logoutAll() : logout());
    } catch (error) {
      // 401 = the session is already gone, which is the outcome we wanted.
      if (!(isApiError(error) && error.status === 401)) {
        setBusy(false);
        toast.error("Couldn't sign out", { description: "Check your connection and try again." });
        return;
      }
    }
    getQueryClient().clear();
    // Full document load on purpose: it discards every in-memory trace of the session.
    browserNavigation.assign("/login");
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="flex h-9 items-center gap-2 rounded-full ps-1 pe-2 transition-colors hover:bg-muted data-[state=open]:bg-muted"
          aria-label={`Account menu for ${user.fullName}`}
        >
          {/* The picture (or CSS-drawn initials) is decorative: the button's only text is the name (WCAG 2.5.3). */}
          <UserAvatar name={user.fullName} url={user.avatarUrl} />
          <span className="hidden max-w-36 truncate text-sm font-medium sm:block">{user.fullName}</span>
          <ChevronDown className="size-4 text-muted" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64">
          <DropdownMenuLabel>
            <div className="flex items-center gap-3">
              <UserAvatar name={user.fullName} url={user.avatarUrl} size="md" />
              <div className="min-w-0">
                <p className="truncate font-semibold">{user.fullName}</p>
                <p className="truncate text-xs font-normal text-muted">{user.email}</p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone="primary">{user.roleLabel}</Badge>
              {user.mfa ? (
                <Badge tone="success">
                  <ShieldCheck aria-hidden="true" />
                  2-step verified
                </Badge>
              ) : null}
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {/* In a view, password and sign-out would act on the administrator's own session. */}
          {viewAs ? null : (
            <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
              <KeyRound aria-hidden="true" />
              Change password
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
            <Keyboard aria-hidden="true" />
            Keyboard shortcuts
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {viewAs ? (
            <DropdownMenuItem onSelect={() => void endImpersonation().catch(() => toast.error("Could not end this session. Please try again."))}>
              <Eye aria-hidden="true" />
              End impersonation
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => void signOut(false)} disabled={busy}>
                <LogOut aria-hidden="true" />
                Sign out
              </DropdownMenuItem>
              <DropdownMenuItem tone="danger" onSelect={() => setConfirmAll(true)} disabled={busy}>
                <MonitorSmartphone aria-hidden="true" />
                Sign out everywhere
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {passwordUsed ? <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} /> : null}

      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Sign out everywhere?"
        description="This ends your session on every device and browser, including this one. You will need to sign in again."
        confirmLabel="Sign out everywhere"
        destructive
        loading={busy}
        onConfirm={() => void signOut(true)}
      />
    </>
  );
}
