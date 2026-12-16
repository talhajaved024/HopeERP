"use client";

import type { ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Camera, HandCoins, HeartHandshake, ReceiptText, ShieldCheck, Workflow, type LucideIcon } from "lucide-react";
import { Brand } from "@/components/brand";
import { isDonorAuthPath } from "@/lib/donor-routes";
import { cn } from "@/lib/utils";
import { FLIP_SPRING, NO_MOTION } from "@/features/donor-auth/motion";

interface Side {
  label: string;
  headline: string;
  highlights: { icon: LucideIcon; text: string }[];
  footnote: string;
}

const STAFF: Side = {
  label: "Staff",
  headline: "Generosity, accounted for.",
  highlights: [
    { icon: HandCoins, text: "Every donation, payment and receipt in one trusted ledger." },
    { icon: Workflow, text: "From pledge to project completion without a spreadsheet." },
    { icon: ShieldCheck, text: "Role-based access, two-step verification and a full audit trail." },
  ],
  footnote: "Authorised HOPE Club staff only. Activity is logged.",
};

const DONOR: Side = {
  label: "Donor",
  headline: "See what your giving built.",
  highlights: [
    { icon: HeartHandshake, text: "Every donation you have made, and how much of it has been received." },
    { icon: Camera, text: "Photos and videos from the projects your donations fund, as they progress." },
    { icon: ReceiptText, text: "Your receipts, ready to download whenever you need them." },
  ],
  footnote: "Only you can see your donations. Your details are stored encrypted.",
};

/**
 * The sign-in screen. Staff side: the dark panel on the left, the form on the right. Donor side:
 * the two trade places. Each half keeps its width and slides to the other side on one spring
 * (a shared layout animation), so the switch reads as the page turning over rather than a reload.
 * Below `lg` only the form is shown and nothing travels.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const donor = isDonorAuthPath(pathname, useSearchParams().get("as"));
  const spring = useReducedMotion() ? NO_MOTION : FLIP_SPRING;
  const side = donor ? DONOR : STAFF;

  return (
    <div
      className={cn(
        "grid min-h-dvh overflow-x-clip",
        // The dark panel is always the 5fr column; only its side changes.
        donor ? "lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]" : "lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]",
      )}
    >
      <motion.aside
        layout="position"
        transition={spring}
        className={cn(
          "auth-backdrop relative z-10 hidden flex-col justify-between overflow-hidden p-10 text-sidebar-fg lg:flex",
          donor && "lg:order-2",
        )}
      >
        <Brand onDark size="lg" priority label={side.label} />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={side.label}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={spring === NO_MOTION ? NO_MOTION : { duration: 0.22, ease: "easeOut" }}
            className="max-w-md"
          >
            <p className="font-display text-3xl leading-tight font-semibold tracking-tight text-balance">{side.headline}</p>
            <ul className="mt-8 flex flex-col gap-4">
              {side.highlights.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-start gap-3 text-sm text-sidebar-fg/90">
                  <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-input bg-sidebar-hover">
                    <Icon className="size-4 text-primary" aria-hidden="true" />
                  </span>
                  <span className="pt-1.5">{text}</span>
                </li>
              ))}
            </ul>
          </motion.div>
        </AnimatePresence>
        <p className="text-xs text-sidebar-muted">{side.footnote}</p>
      </motion.aside>

      <motion.main
        layout="position"
        transition={spring}
        className={cn("flex flex-col items-center justify-center px-4 py-10 sm:px-8", donor && "lg:order-1")}
      >
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Brand size="md" priority label={side.label} />
          </div>
          {children}
        </div>
      </motion.main>
    </div>
  );
}

/** What is shown for the instant before the address is known (same layout as the staff side). */
export function AuthShellFallback({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="auth-backdrop hidden lg:block" />
      <main className="flex flex-col items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
