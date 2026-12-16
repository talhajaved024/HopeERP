"use client";

import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { msSinceSessionRefresh, refreshSession } from "@/lib/bff-client";
import { loginUrl } from "@/lib/safe-next";
import { logout } from "@/features/auth/api";

export const IDLE_LIMIT_MS = 30 * 60_000;
/** Access tokens live 15 minutes; rotating every ~10 keeps an open, visible tab signed in. */
export const KEEP_ALIVE_MS = 10 * 60_000;
const TICK_MS = 20_000;
const ACTIVITY_WRITE_THROTTLE_MS = 10_000;

// Non-sensitive timestamps, shared between tabs so they agree on activity and on locking.
const ACTIVITY_KEY = "hope.session.active-at";
const LOCKED_KEY = "hope.session.locked-at";

function readStamp(key: string): number {
  try {
    return Number(window.localStorage.getItem(key) ?? "0") || 0;
  } catch {
    return 0;
  }
}

function writeStamp(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    /* storage unavailable: tabs just track activity independently */
  }
}

/**
 * Two session duties of the portal shell:
 *  1. keep-alive — rotate the cookies every ~10 minutes while the tab is visible, through the
 *     same single-flight path as the 401 handler (never concurrently);
 *  2. idle lock — after 30 minutes without input the session is ended server-side and the
 *     screen is covered until the user signs in again.
 */
export function SessionGuard() {
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let lastActivity = Date.now();
    let lastWrite = 0;
    let lastKeepAliveAttempt = 0;
    let isLocked = false;
    writeStamp(ACTIVITY_KEY, lastActivity);

    const lock = (broadcast: boolean) => {
      if (isLocked) return;
      isLocked = true;
      setLocked(true);
      if (broadcast) {
        writeStamp(LOCKED_KEY, Date.now());
        // End the session for real; the overlay alone would only be cosmetic.
        void logout().catch(() => undefined);
      }
    };

    const onActivity = () => {
      if (isLocked) return;
      const now = Date.now();
      lastActivity = now;
      if (now - lastWrite > ACTIVITY_WRITE_THROTTLE_MS) {
        lastWrite = now;
        writeStamp(ACTIVITY_KEY, now);
      }
    };

    const tick = () => {
      if (isLocked) return;
      const now = Date.now();
      const active = Math.max(lastActivity, readStamp(ACTIVITY_KEY));
      if (now - active >= IDLE_LIMIT_MS) {
        lock(true);
        return;
      }
      if (
        document.visibilityState === "visible" &&
        msSinceSessionRefresh() >= KEEP_ALIVE_MS &&
        now - lastKeepAliveAttempt >= KEEP_ALIVE_MS / 2
      ) {
        lastKeepAliveAttempt = now;
        void refreshSession();
      }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCKED_KEY && event.newValue) lock(false);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };

    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const name of events) window.addEventListener(name, onActivity, { passive: true });
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(tick, TICK_MS);
    const first = window.setTimeout(tick, 1_000);

    return () => {
      for (const name of events) window.removeEventListener(name, onActivity);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
      window.clearTimeout(first);
    };
  }, []);

  const signInAgain = () => {
    window.location.assign(loginUrl(`${window.location.pathname}${window.location.search}`));
  };

  return (
    <Dialog open={locked}>
      <DialogContent
        size="sm"
        hideClose
        role="alertdialog"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        overlayClassName="backdrop-blur-xl"
        className="items-center px-6 py-8 text-center"
      >
        <span className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-muted">
          <Lock className="size-5" aria-hidden="true" />
        </span>
        <DialogTitle>Session locked</DialogTitle>
        <DialogDescription className="mt-1.5 max-w-xs">
          You were inactive for 30 minutes, so we signed you out to protect donor data. Sign in again to pick
          up where you left off.
        </DialogDescription>
        <Button size="lg" className="mt-6 w-full" onClick={signInAgain} autoFocus>
          Sign in again
        </Button>
      </DialogContent>
    </Dialog>
  );
}
