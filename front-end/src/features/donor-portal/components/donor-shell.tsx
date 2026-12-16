"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { LogOut } from "lucide-react";
import type { DonorAnnouncementList, DonorSession } from "@hope/shared";
import { UpdateBanner } from "@/components/app-update";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { DONOR_HOME_URL, DONOR_LOGIN_URL } from "@/lib/donor-routes";
import { donorLogout } from "@/features/donor-auth/api";
import { AnnouncementBell } from "@/features/donor-portal/components/donor-announcements";

export function SignOutButton() {
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setBusy(true);
    // Whatever the answer, leave: the sign-in page is the right place to be either way.
    await donorLogout().catch(() => undefined);
    window.location.assign(DONOR_LOGIN_URL);
  };
  return (
    <Button variant="secondary" size="sm" loading={busy} onClick={() => void signOut()}>
      <LogOut aria-hidden="true" />
      Sign out
    </Button>
  );
}

/**
 * The donor's own area: a plain header and one column. Deliberately not the staff shell: no
 * sidebar or search, and nothing that could lead to a staff screen. Its bell holds the club's
 * announcements to donors, not the staff notifications.
 */
export function DonorShell({ donor, announcements, children }: { donor: DonorSession; announcements: DonorAnnouncementList; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-50 focus:rounded-input focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:shadow-soft"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href={DONOR_HOME_URL} className="rounded-sm" aria-label="HOPE Club donor portal, my donations">
            <Brand size="sm" label="Donor" />
          </Link>
          <div className="flex items-center gap-2">
            <div className="hidden text-end leading-tight sm:block">
              <p className="max-w-56 truncate text-sm font-medium">{donor.fullName}</p>
              {donor.state === "active" && <CodeText className="text-xs text-muted">{donor.donorCode}</CodeText>}
            </div>
            <AnnouncementBell list={announcements} />
            <ThemeToggle />
            <SignOutButton />
          </div>
        </div>
        <UpdateBanner />
      </header>
      <main id="main" className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
