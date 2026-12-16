import { Suspense, type ReactNode } from "react";
import { UpdateBanner } from "@/components/app-update";
import { AuthShell, AuthShellFallback } from "@/features/donor-auth/components/auth-shell";

/**
 * Sign-in screens for staff and for donors. The shell reads the address to decide which side is
 * showing, and animates the switch between them (see `AuthShell`).
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <UpdateBanner />
      <Suspense fallback={<AuthShellFallback>{children}</AuthShellFallback>}>
        <AuthShell>{children}</AuthShell>
      </Suspense>
    </>
  );
}
