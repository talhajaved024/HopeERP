"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, ZoomIn, ZoomOut } from "lucide-react";
import { donationProofFilePath, type Donation, type ProofKind } from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { browserViewPrefix } from "@/lib/view-as";
import { useDonationProofs } from "./use-donation-proofs";

/** Both donation and submission files are audited, same-origin BFF resources. */
export function ProofFile({ path, kind }: { path: string; kind: ProofKind }) {
  const src = "/bff" + browserViewPrefix() + path;
  const externalOnly = kind === "pdf" && navigator.pdfViewerEnabled === false;
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    if (externalOnly || state !== "loading") return;
    const timer = window.setTimeout(() => setState("error"), 30_000);
    return () => window.clearTimeout(timer);
  }, [externalOnly, state]);

  return (
    <>
      {externalOnly ? (
        <p className="text-sm">This device can&apos;t show a PDF here. Open it in a new tab.</p>
      ) : (
        <div className="relative h-[52dvh] overflow-auto rounded-input border border-border bg-muted sm:h-[60dvh]">
          {state === "loading" && (
            <div
              role="status"
              className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-sm text-fg/75"
            >
              Loading payment proof…
            </div>
          )}
          {state === "error" ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-3 text-center text-sm">
              <p role="alert">Couldn’t display this payment proof.</p>
              <Button
                variant="secondary"
                onClick={() => {
                  setAttempt(attempt + 1);
                  setState("loading");
                }}
              >
                Retry
              </Button>
            </div>
          ) : kind === "pdf" ? (
            <iframe
              key={attempt}
              title="Payment proof PDF"
              src={src}
              className="size-full border-0"
              onError={() => setState("error")}
              onLoad={(event) => {
                // A failed same-origin request also fires load, with a problem document.
                const type = event.currentTarget.contentDocument?.contentType;
                setState(type && type !== "application/pdf" ? "error" : "ready");
              }}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated BFF request, never optimized or cached
            <img
              key={attempt}
              alt="Payment proof"
              src={src}
              className={cn(
                "block object-contain",
                zoom ? "h-[110dvh] w-[200%] max-w-none" : "size-full",
              )}
              onLoad={() => setState("ready")}
              onError={() => setState("error")}
            />
          )}
        </div>
      )}
      <div className="flex flex-row-reverse flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" asChild>
          <a href={src} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" /> Open in a new tab
          </a>
        </Button>
        {kind === "image" && state === "ready" && (
          <Button size="sm" variant="ghost" onClick={() => setZoom(!zoom)}>
            {zoom ? <ZoomOut aria-hidden="true" /> : <ZoomIn aria-hidden="true" />}
            {zoom ? "Fit to window" : "Enlarge"}
          </Button>
        )}
      </div>
    </>
  );
}

function Gallery({ donationId, initialId }: { donationId: string; initialId?: string }) {
  const query = useDonationProofs(donationId);
  const [selection, select] = useState(initialId);
  if (query.isPending)
    return (
      <div role="status" aria-label="Loading payment proofs">
        <Skeleton className="h-64" />
      </div>
    );
  if (query.isError) return <QueryError error={query.error} onRetry={() => void query.refetch()} />;
  const files = query.data.data;
  const index = selection ? files.findIndex((file) => file.id === selection) : 0;
  const file = files[index];
  if (!file) return <p role="status">This payment proof is no longer available.</p>;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p aria-live="polite" className="text-muted">
          {file.sentByDonor ? "Sent by the donor" : "Added by staff"} ·{" "}
          {formatDateTime(file.createdAt)}
        </p>
        {files.length > 1 && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!index}
              onClick={() => select(files[index - 1]?.id)}
            >
              <ArrowLeft aria-hidden="true" /> Previous
            </Button>
            <span aria-live="polite" className="tabular">
              {index + 1} of {files.length}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={index === files.length - 1}
              onClick={() => select(files[index + 1]?.id)}
            >
              Next <ArrowRight aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
      <ProofFile key={file.id} path={donationProofFilePath(donationId, file.id)} kind={file.kind} />
    </>
  );
}

export function DonationProofViewer({
  donation,
  initialId,
  open,
}: {
  donation: Donation;
  initialId?: string;
  open: boolean;
}) {
  return (
    <DialogContent size="xl" className="min-w-0">
      <DialogHeader>
        <DialogTitle>Payment proof</DialogTitle>
        <DialogDescription className="break-words">
          {donation.donorName} · {formatMoney(donation.amount, donation.currency)}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-3">
        {open && <Gallery donationId={donation.id} initialId={initialId} />}
      </DialogBody>
    </DialogContent>
  );
}
