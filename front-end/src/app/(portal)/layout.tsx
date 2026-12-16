import type { ReactNode } from "react";
import type { Lookups, MeResponse } from "@hope/shared";
import { UpdateBanner } from "@/components/app-update";
import { LookupsProvider } from "@/components/shell/lookups-context";
import { PortalShell } from "@/components/shell/portal-shell";
import { ServiceBusy, type BusyReason } from "@/components/shell/service-busy";
import { SessionProvider } from "@/components/shell/session-context";
import { requireSession } from "@/lib/auth";
import { getLookups } from "@/lib/lookups";
import { isApiError } from "@/lib/problem";

/** API answers that pass by themselves: show the "busy" screen instead of an error page. */
function busyReason(error: unknown): { reason: BusyReason; retryAfter: number | null } | null {
  if (!isApiError(error)) return null;
  if (error.status === 429) return { reason: "rate-limited", retryAfter: error.retryAfter };
  if ([502, 503, 504].includes(error.status)) return { reason: "unavailable", retryAfter: error.retryAfter };
  return null;
}

export default async function PortalLayout({ children }: { children: ReactNode }) {
  let session: MeResponse;
  let lookups: Lookups;
  try {
    // 401 from GET /auth/me → redirect to /login?next=… (redirect() throws; it is re-thrown below).
    session = await requireSession();
    // Roles, payment methods and status labels, from the database.
    lookups = await getLookups();
  } catch (error) {
    const busy = busyReason(error);
    if (!busy) throw error;
    return (
      <>
        <UpdateBanner />
        <ServiceBusy reason={busy.reason} retryAfter={busy.retryAfter} />
      </>
    );
  }

  return (
    <SessionProvider session={session}>
      <LookupsProvider lookups={lookups}>
        <PortalShell viewing={!!session.viewAs}>{children}</PortalShell>
      </LookupsProvider>
    </SessionProvider>
  );
}
