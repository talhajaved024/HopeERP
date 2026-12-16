"use client";

import { createContext, use, type ReactNode } from "react";
import type { MeResponse, Permission } from "@hope/shared";
import { can } from "@/lib/rbac";

export const SessionContext = createContext<MeResponse | null>(null);

/** Makes the signed-in user + permission list (never tokens) available to client islands. */
export function SessionProvider({ session, children }: { session: MeResponse; children: ReactNode }) {
  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession(): MeResponse {
  const session = use(SessionContext);
  if (!session) throw new Error("useSession must be used inside the portal shell");
  return session;
}

/** True in an administrator's read-only view of another user's portal (a super user's view can write). */
export function useReadOnly(): boolean {
  const { viewAs } = useSession();
  return !!viewAs && !viewAs.canWrite;
}

/** UI-only check — hides controls; the API still enforces the permission. */
export function useCan(permission: Permission): boolean {
  const session = useSession();
  const readOnly = !!session.viewAs && !session.viewAs.canWrite;
  return (!readOnly || permission.endsWith(":read")) && can(session.permissions, permission);
}
