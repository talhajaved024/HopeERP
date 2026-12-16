"use client";

import { createContext, use, useCallback, useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { runningVersion, watchVersion } from "@/lib/app-version";

const UpdateContext = createContext<{
  show: boolean;
  later: () => void;
  chunkFailed: () => void;
} | null>(null);

// A missing chunk may be the first sign of a deployment, before the next version check.
const UNKNOWN = Symbol("missing chunk");

export function UpdateProvider({ children }: { children: ReactNode }) {
  const running = runningVersion();
  const [notice, setNotice] = useState<{ build: string | typeof UNKNOWN; dismissed: boolean } | null>(null);
  const chunkFailed = useCallback(() => {
    if (running !== "dev") setNotice((previous) => previous ?? { build: UNKNOWN, dismissed: false });
  }, [running]);

  useEffect(
    () =>
      watchVersion(
        running,
        (version) => {
          setNotice((previous) => {
            if (version === running) return previous?.dismissed || previous?.build === UNKNOWN ? previous : null;
            if (previous?.build === version) return previous;
            // Later also applies if the user dismissed the chunk notice before we knew the release ID.
            return { build: version, dismissed: previous?.build === UNKNOWN && previous.dismissed };
          });
        },
        chunkFailed,
      ),
    [running, chunkFailed],
  );

  const later = () => setNotice((previous) => previous && { ...previous, dismissed: true });
  return <UpdateContext value={{ show: !!notice && !notice.dismissed, later, chunkFailed }}>{children}</UpdateContext>;
}

export function UpdateBanner({ onReload = () => window.location.reload() }: { onReload?: () => void }) {
  const update = use(UpdateContext);
  if (!update || runningVersion() === "dev") return null;
  return (
    <div role="status" aria-live="polite" className="sticky top-0 z-20">
      {update.show && (
        <div className="tone-info tone-soft flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2 text-sm sm:px-5">
          <RefreshCw className="hidden size-4 shrink-0 sm:block" aria-hidden="true" />
          <p className="min-w-0 flex-auto basis-80 text-fg">
            <strong className="font-semibold">HOPE Club ERP was updated.</strong> Reload to get the latest version. You
            stay signed in; save what you are typing first.
          </p>
          <div className="ms-auto flex gap-2">
            <Button size="sm" variant="ghost" onClick={update.later}>
              Later
            </Button>
            <Button size="sm" onClick={onReload}>
              Reload
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Render in place of a missing chunk, leaving the host screen and any drafts mounted. */
export function MissingChunk() {
  const notify = use(UpdateContext)?.chunkFailed;
  useEffect(() => {
    notify?.();
  }, [notify]);
  return null;
}

// Only attach this to an import promise. Browsers can reject it with a generic network error.
export function chunkFallback(error: unknown) {
  if (runningVersion() === "dev") throw error;
  return MissingChunk;
}
