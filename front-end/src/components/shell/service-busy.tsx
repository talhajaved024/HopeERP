"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Hourglass, RefreshCw } from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";

/** Waits are kept between these bounds, whatever the API suggests. */
const MIN_WAIT_SECONDS = 3;
const MAX_WAIT_SECONDS = 60;

export type BusyReason = "rate-limited" | "unavailable";

/**
 * Shown instead of the portal when the API answers "too many requests" or is briefly
 * unreachable while a page is being prepared. Nothing is lost: it counts down and tries again
 * by itself (a fresh server render), or at once with "Try now".
 */
export function ServiceBusy({ reason, retryAfter }: { reason: BusyReason; retryAfter: number | null }) {
  const router = useRouter();
  const wait = Math.min(MAX_WAIT_SECONDS, Math.max(MIN_WAIT_SECONDS, retryAfter ?? 10));
  const [left, setLeft] = useState(wait);

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      const remaining = Math.max(0, wait - Math.floor((Date.now() - started) / 1000));
      setLeft(remaining);
      if (remaining === 0) {
        clearInterval(timer);
        router.refresh();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [wait, router]);

  const title = reason === "rate-limited" ? "Lots of activity right now" : "The service is briefly unavailable";
  const detail =
    reason === "rate-limited"
      ? "Too many requests arrived from your account in a short time, so the portal is pausing for a moment."
      : "The portal could not reach its server. This usually passes within a few seconds.";

  return (
    <main id="main" className="grid min-h-dvh place-items-center bg-bg px-4">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <Brand size="md" />
        <span className="tone-warning tone-soft inline-flex size-12 items-center justify-center rounded-full border">
          <Hourglass className="size-6" aria-hidden="true" />
        </span>
        <div role="status" className="space-y-2">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted">{detail} Nothing you saved is lost.</p>
        </div>
        <p className="text-sm text-muted" aria-hidden="true">
          {left > 0 ? `Trying again in ${left} s…` : "Trying again…"}
        </p>
        <Button
          onClick={() => {
            setLeft(0);
            router.refresh();
          }}
        >
          <RefreshCw aria-hidden="true" />
          Try now
        </Button>
      </div>
    </main>
  );
}
