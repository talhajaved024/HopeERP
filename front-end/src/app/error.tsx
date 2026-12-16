"use client";

import { use, useEffect } from "react";
import { TriangleAlert } from "lucide-react";
import { MissingChunk, UpdateBanner } from "@/components/app-update";
import { SessionContext } from "@/components/shell/session-context";
import { isChunkFailure, runningVersion } from "@/lib/app-version";
import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const inShell = use(SessionContext) !== null;
  useEffect(() => {
    // Only the opaque digest; never the message (it may contain record data).
    if (error.digest) console.error("Render error", error.digest);
  }, [error.digest]);

  if (runningVersion() !== "dev" && isChunkFailure(error)) {
    return (
      <>
        {!inShell && <UpdateBanner />}
        <MissingChunk />
        <div className="p-4 text-center">
          <Button variant="secondary" onClick={reset}>
            Try again
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      {!inShell && <UpdateBanner />}
      <main className="grid min-h-[70dvh] place-items-center px-4">
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <span className="tone-danger tone-soft inline-flex size-12 items-center justify-center rounded-full border">
            <TriangleAlert className="size-6" aria-hidden="true" />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">Something went wrong</h1>
          <p className="text-sm text-muted">
            The page could not be loaded. The service may be temporarily unavailable — please try again.
          </p>
          {error.digest ? <p className="font-mono text-xs text-muted">Reference: {error.digest}</p> : null}
          <Button className="mt-2" onClick={reset}>
            Try again
          </Button>
        </div>
      </main>
    </>
  );
}
