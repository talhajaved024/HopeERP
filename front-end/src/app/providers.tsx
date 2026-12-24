"use client";

import { useEffect, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { UpdateProvider } from "@/components/app-update";
import { PageNonce } from "@/components/ui/nonce";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getQueryClient } from "@/lib/query-client";

export function Providers({ children, nonce }: { children: ReactNode; nonce?: string }) {
  const queryClient = getQueryClient();

  // Radix dialogs lock body scroll through a runtime <style> element (react-remove-scroll).
  // That library reads the standard `__webpack_nonce__` global, so the element carries the
  // page's CSP nonce instead of being blocked by `style-src 'nonce-…'`.
  useEffect(() => {
    if (nonce) (globalThis as { __webpack_nonce__?: string }).__webpack_nonce__ = nonce;
  }, [nonce]);

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange nonce={nonce}>
      <QueryClientProvider client={queryClient}>
        <NuqsAdapter>
          <UpdateProvider>
            <PageNonce value={nonce}>
              <TooltipProvider delayDuration={250}>{children}</TooltipProvider>
            </PageNonce>
          </UpdateProvider>
        </NuqsAdapter>
        <Toaster />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
