"use client";

import { TextTooltip } from "@/components/ui/tooltip";
import { LogOut, MonitorSmartphone } from "lucide-react";
import type { AdminUser } from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format";
import { useUserSessions } from "@/features/users/hooks/use-users";

/** "Mozilla/5.0 (Windows NT 10.0…) … Chrome/131 …" → "Chrome on Windows" (best effort, display only). */
export function describeUserAgent(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\/|Opera/.test(userAgent)
      ? "Opera"
      : /Firefox\//.test(userAgent)
        ? "Firefox"
        : /Chrome\//.test(userAgent)
          ? "Chrome"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : null;
  const os = /Windows/.test(userAgent)
    ? "Windows"
    : /Android/.test(userAgent)
      ? "Android"
      : /iPhone|iPad|iOS/.test(userAgent)
        ? "iOS"
        : /Mac OS X|Macintosh/.test(userAgent)
          ? "macOS"
          : /Linux/.test(userAgent)
            ? "Linux"
            : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown device";
}

export function UserSessionsDialog({
  user,
  onOpenChange,
  onRevokeAll,
}: {
  /** The user whose sessions are listed; null keeps the dialog closed. */
  user: AdminUser | null;
  onOpenChange: (open: boolean) => void;
  /** Opens the "Sign out everywhere" confirmation for this user. */
  onRevokeAll: (user: AdminUser) => void;
}) {
  return (
    <Dialog open={user !== null} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {user ? <SessionsBody user={user} onClose={() => onOpenChange(false)} onRevokeAll={onRevokeAll} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function SessionsBody({
  user,
  onClose,
  onRevokeAll,
}: {
  user: AdminUser;
  onClose: () => void;
  onRevokeAll: (user: AdminUser) => void;
}) {
  const query = useUserSessions(user.id);
  const sessions = query.data?.data ?? [];

  return (
    <>
      <DialogHeader>
        <DialogTitle>Sessions</DialogTitle>
        <DialogDescription>Devices and browsers where {user.fullName} is currently signed in.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        {query.isPending ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading sessions">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : sessions.length === 0 ? (
          <EmptyState icon={MonitorSmartphone} title="No active sessions" description="This user is not signed in anywhere." className="py-8" />
        ) : (
          <ul className="divide-y divide-border rounded-card border border-border">
            {sessions.map((session) => (
              <li key={session.id} className="flex items-start gap-3 px-3 py-3">
                <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-input bg-muted text-muted">
                  <MonitorSmartphone className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 text-sm">
                  <TextTooltip
                    className="font-medium"
                    label={session.userAgent || describeUserAgent(session.userAgent)}
                  >
                    {describeUserAgent(session.userAgent)}
                  </TextTooltip>
                  <p className="text-xs text-muted">
                    <span className="tabular font-mono">{session.ipAddress ?? "Unknown IP"}</span> · signed in{" "}
                    {formatDateTime(session.createdAt)} · expires {formatDateTime(session.expiresAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        {sessions.length > 0 ? (
          <Button variant="danger" onClick={() => onRevokeAll(user)}>
            <LogOut aria-hidden="true" />
            Sign out everywhere
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}
