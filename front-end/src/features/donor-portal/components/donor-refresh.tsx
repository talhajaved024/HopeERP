"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";

/** A staff decision can move a submission into donations. Refresh the whole
 * server-rendered home, including totals, even if there were no waiting forms. */
export function RefreshDonorHome() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);
  return null;
}

export function DonorReadError({ what, retryAfter }: { what: string; retryAfter: number | null }) {
  const router = useRouter();
  const [loading, start] = useTransition();
  const [waiting, setWaiting] = useState(!!retryAfter);
  useEffect(() => {
    if (!retryAfter) return;
    const timer = window.setTimeout(() => setWaiting(false), retryAfter * 1000);
    return () => window.clearTimeout(timer);
  }, [retryAfter]);
  return (
    <FormAlert className="mb-5">
      <p>
        {waiting
          ? "Too many tries. Please wait a few minutes."
          : "We couldn’t load " + what + ". Please try again."}
      </p>
      <Button
        className="mt-2"
        variant="secondary"
        disabled={waiting}
        loading={loading}
        onClick={() => start(() => router.refresh())}
      >
        Retry
      </Button>
    </FormAlert>
  );
}
