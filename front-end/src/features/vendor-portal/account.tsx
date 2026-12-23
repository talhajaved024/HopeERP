"use client";

import { useState } from "react";
import { ArrowLeft, LogOut } from "lucide-react";
import type { VendorSession } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { toastProblem } from "@/lib/form-errors";
import { vendorRequest } from "@/lib/vendor-client";

export function Account({ vendor, back }: { vendor: VendorSession; back?: boolean }) {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      await vendorRequest("/auth/logout", { method: "POST" });
      window.location.replace("/vendor/login");
    } catch (error) {
      toastProblem(error, "Couldn’t sign out");
      setBusy(false);
    }
  }
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      {back ? (
        <Button asChild className="h-11" variant="link"><a href="/vendor"><ArrowLeft aria-hidden />My projects</a></Button>
      ) : (
        <div>
          <p className="font-medium">{vendor.name}</p>
          <CodeText className="text-xs text-muted">{vendor.vendorCode}</CodeText>
        </div>
      )}
      <Button variant="secondary" className="h-11" loading={busy} onClick={logout}><LogOut aria-hidden />Sign out</Button>
    </div>
  );
}
