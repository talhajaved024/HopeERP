"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { HeartHandshake, IdCard } from "lucide-react";
import { FormAlert } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { LoginForm } from "@/features/auth/components/login-form";
import { DonorLoginForm } from "@/features/donor-auth/components/donor-login-form";
import { FLIP_SPRING, NO_MOTION } from "@/features/donor-auth/motion";

const TABS = [
  { donor: false, label: "Staff", icon: IdCard },
  { donor: true, label: "Donor", icon: HeartHandshake },
] as const;

const GOOGLE_ERRORS: Record<string, string> = {
  google: "We couldn't sign you in with Google. Please try again, or use your email and password.",
  "google-cancelled": "Google sign-in was cancelled.",
  // The Google account uses an address Google does not run (not Gmail, not a Google Workspace).
  "google-address":
    "Google can't confirm that email address for us, because it isn't a Gmail or Google Workspace address. Please create a donor account with that email and a password instead.",
};

/** One side of the card. The side facing away is inert: no focus, no clicks, hidden from screen readers. */
function Face({ active, back = false, children }: { active: boolean; back?: boolean; children: ReactNode }) {
  return (
    <div
      data-face={active ? "active" : "hidden"}
      inert={!active}
      aria-hidden={!active}
      className={cn("col-start-1 row-start-1 [backface-visibility:hidden]", back && "[transform:rotateY(180deg)]")}
    >
      {children}
    </div>
  );
}

/**
 * Staff and donor sign-in on one card. Choosing "Donor" turns the card over (and the page's two
 * halves trade places, see `AuthShell`); both forms stay mounted, so nothing is lost by flipping
 * back. The choice lives in the address (`?as=donor`), so it can be linked to and survives a
 * reload, and is changed without asking the server for the page again.
 */
export function LoginSwitcher({
  next,
  twoStep,
  googleEnabled,
}: {
  next: string | null;
  /** The visitor was sent here because their staff session needs two-step verification. */
  twoStep: boolean;
  googleEnabled: boolean;
}) {
  const params = useSearchParams();
  const donor = params.get("as") === "donor";
  const error = GOOGLE_ERRORS[params.get("error") ?? ""];
  const spring = useReducedMotion() ? NO_MOTION : FLIP_SPRING;
  const card = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  // After a flip, typing continues in the form that is now in front.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    card.current?.querySelector<HTMLInputElement>('[data-face="active"] input')?.focus({ preventScroll: true });
  }, [donor]);

  const select = (toDonor: boolean) => {
    if (toDonor === donor) return;
    const url = new URL(window.location.href);
    if (toDonor) url.searchParams.set("as", "donor");
    else url.searchParams.delete("as");
    url.searchParams.delete("error");
    // Next keeps `useSearchParams` in step with the History API: no request, no reload.
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  };

  return (
    <>
      <div role="tablist" aria-label="Who is signing in" className="mb-7 grid grid-cols-2 rounded-input border border-border bg-muted p-1">
        {TABS.map(({ donor: forDonor, label, icon: Icon }) => {
          const selected = forDonor === donor;
          return (
            <button
              key={label}
              type="button"
              role="tab"
              id={`signin-tab-${label.toLowerCase()}`}
              aria-selected={selected}
              aria-controls="signin-panel"
              onClick={() => select(forDonor)}
              className={cn(
                "relative inline-flex h-9 items-center justify-center gap-2 rounded-[6px] text-sm font-medium transition-colors",
                selected ? "text-fg" : "text-fg/75 hover:text-fg",
              )}
            >
              {selected ? (
                <motion.span
                  layoutId="signin-tab-pill"
                  transition={spring}
                  className="absolute inset-0 rounded-[6px] border border-border bg-surface shadow-xs"
                />
              ) : null}
              <span className="relative inline-flex items-center gap-2">
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </span>
            </button>
          );
        })}
      </div>

      <div id="signin-panel" role="tabpanel" aria-labelledby={`signin-tab-${donor ? "donor" : "staff"}`} className="[perspective:1400px]">
        <motion.div
          ref={card}
          initial={false}
          animate={{ rotateY: donor ? 180 : 0 }}
          transition={spring}
          className="grid [transform-style:preserve-3d]"
        >
          <Face active={!donor}>
            <h1 className="font-display text-xl font-semibold tracking-tight">Sign in</h1>
            <p className="mt-1 mb-6 text-sm text-muted">Use your HOPE Club staff account.</p>
            {twoStep ? (
              <FormAlert tone="info" title="Two-step verification is now required" className="mb-6">
                Sign in again. You will then be guided to set up an authenticator app on your phone, and
                from then on you will enter a 6-digit code when you sign in.
              </FormAlert>
            ) : null}
            <LoginForm next={next} />
          </Face>

          <Face active={donor} back>
            {/* One page heading at a time: this side's title is a heading only while it is in front. */}
            <p role="heading" aria-level={1} className="font-display text-xl font-semibold tracking-tight">
              Donor sign in
            </p>
            <p className="mt-1 mb-6 text-sm text-muted">See your donations, their progress, and photos from the field.</p>
            {error ? <FormAlert className="mb-4">{error}</FormAlert> : null}
            <DonorLoginForm googleEnabled={googleEnabled} />
          </Face>
        </motion.div>
      </div>
    </>
  );
}
