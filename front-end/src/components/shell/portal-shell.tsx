import type { ReactNode } from "react";
import { UpdateBanner } from "@/components/app-update";
import { ImpersonationBanner } from "@/components/shell/impersonation-shell";
import { SessionGuard } from "@/components/shell/session-guard";
import { ShellOverlays } from "@/components/shell/shell-overlays";
import { GlobalShortcuts } from "@/components/shell/shortcuts";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";

/**
 * Frame of every signed-in page: navy sidebar, top bar, palette, shortcuts, session guard.
 * `viewing`: an administrator's view of another user's portal — the same frame for that user,
 * under an impersonation banner. The session guard is left out there: its idle lock and
 * keep-alive act on the administrator's own session, which the view must never end or rotate.
 */
export function PortalShell({ children, viewing = false }: { children: ReactNode; viewing?: boolean }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only z-[70] rounded-input bg-surface px-4 py-2 text-sm font-medium shadow-soft focus:not-sr-only focus:fixed focus:start-3 focus:top-3"
      >
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-30">
          {viewing ? <ImpersonationBanner /> : null}
          <Topbar />
          <UpdateBanner />
        </div>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 outline-none sm:px-5 lg:px-7 lg:py-6">
          {children}
        </main>
      </div>
      <ShellOverlays />
      <GlobalShortcuts />
      {viewing ? null : <SessionGuard />}
    </div>
  );
}
