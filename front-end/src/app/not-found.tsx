import { headers } from "next/headers";
import { viewPrefix } from "@/lib/view-as";
import Link from "next/link";
import { UpdateBanner } from "@/components/app-update";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";

export default async function NotFound() {
  const scope = viewPrefix((await headers()).get("x-hope-path") ?? "");
  return (
    <>
      <UpdateBanner />
      <main className="grid min-h-dvh place-items-center px-4">
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <span className="inline-flex size-12 items-center justify-center rounded-full bg-muted text-muted">
            <Compass className="size-6" aria-hidden="true" />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">Page not found</h1>
          <p className="text-sm text-muted">
            The page or record you are looking for does not exist, or it may have been removed.
          </p>
          <Button asChild className="mt-2">
            <Link href={`${scope}/dashboard`}>Back to dashboard</Link>
          </Button>
        </div>
      </main>
    </>
  );
}
