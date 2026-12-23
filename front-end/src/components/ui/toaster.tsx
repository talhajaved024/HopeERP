"use client";

// Must stay the first import: it stops Sonner from injecting an inline <style> element,
// which the nonce-based CSP would block. The same CSS is served from globals.css.
import "@/lib/suppress-style-injection";
import { Toaster as SonnerToaster, toast } from "sonner";
import { useTheme } from "next-themes";

export { toast };

export function Toaster() {
  const { resolvedTheme } = useTheme();
  return (
    <SonnerToaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position="bottom-right"
      closeButton
      richColors
      duration={5000}
      toastOptions={{
        classNames: {
          toast: "!rounded-card !border-border !font-sans !shadow-soft",
          success: "[--success-text:color-mix(in_oklab,var(--success)_50%,var(--text))]",
          title: "!font-semibold",
          closeButton: "min-h-7 min-w-7",
        },
      }}
    />
  );
}
