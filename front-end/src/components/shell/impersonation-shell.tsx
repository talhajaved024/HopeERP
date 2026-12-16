"use client";

import { useEffect, useState } from "react";
import { Eye, PenLine } from "lucide-react";
import { useSession } from "./session-context";
import { bffGet, bffPost, ApiError } from "@/lib/bff-client";
import { cn } from "@/lib/utils";

const ENDED_PATH = "/view-as/ended";
const HEARTBEAT_MS = 60_000;

/** Ends the view of the current tab; the administrator's own tab and the viewed user are unaffected. */
export async function endImpersonation(): Promise<void> {
  await bffPost("/end");
  window.location.replace(ENDED_PATH);
}

/**
 * Shown above the portal while an administrator views another user's portal. Closes the view
 * when it expires, and when the API stops accepting it (checked whenever the tab regains focus).
 */
export function ImpersonationBanner() {
  const { user, viewAs } = useSession();
  const [failure, setFailure] = useState("");
  useEffect(() => {
    if (!viewAs) return;
    const finish = () => window.location.replace(ENDED_PATH);
    const check = () => {
      if (document.visibilityState === "visible") void bffGet("/auth/me").catch((error: unknown) => {
        if (error instanceof ApiError && [401, 403].includes(error.status)) finish();
      });
    };
    const expiry = window.setTimeout(finish, Math.max(0, Date.parse(viewAs.expiresAt) - Date.now()));
    // Check in every minute while the tab is open, visible or not. A closed tab stops checking
    // in, and the API records the view as ended at its last check-in (after 3 minutes).
    const heartbeat = window.setInterval(() => {
      void bffGet("/auth/me").catch((error: unknown) => {
        if (error instanceof ApiError && [401, 403].includes(error.status)) finish();
      });
    }, HEARTBEAT_MS);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(expiry);
      window.clearInterval(heartbeat);
      window.removeEventListener("focus", check);
    };
  }, [viewAs]);
  if (!viewAs) return null;

  async function end() {
    try {
      await endImpersonation();
    } catch { setFailure("Could not end this session. Please try again."); }
  }
  const Icon = viewAs.canWrite ? PenLine : Eye;
  return (
    <div
      role="region"
      aria-label="Impersonation"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 text-sm sm:px-6",
        viewAs.canWrite ? "tone-warning tone-soft border-b" : "bg-sidebar text-sidebar-fg",
      )}
    >
      <p className="flex min-w-0 items-center gap-2">
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {viewAs.canWrite ? (
          <span>
            <strong>Acting as {user.fullName}</strong> · Changes are saved and recorded under your name
          </span>
        ) : (
          <strong>Viewing as {user.fullName} · Read only</strong>
        )}
      </p>
      <div className="flex items-center gap-3">
        {failure && <span role="alert">{failure}</span>}
        <button type="button" className="rounded-sm font-medium underline underline-offset-4" onClick={() => void end()}>
          End impersonation
        </button>
      </div>
    </div>
  );
}
