import Link from "next/link";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DONOR_HOME_URL } from "@/lib/donor-routes";

export default function DonorNotFound() {
  return (
    <div className="grid place-items-center py-20">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <span className="inline-flex size-12 items-center justify-center rounded-full bg-muted text-muted">
          <Compass className="size-6" aria-hidden="true" />
        </span>
        <h1 className="text-xl font-semibold tracking-tight">We couldn&apos;t find that</h1>
        <p className="text-sm text-muted">This donation is not on your account, or the address is not quite right.</p>
        <Button asChild className="mt-2">
          <Link href={DONOR_HOME_URL}>Back to my donations</Link>
        </Button>
      </div>
    </div>
  );
}
