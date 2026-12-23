import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/shell/theme-toggle";

export const metadata = { title: "Vendor portal", description: "Your HOPE Club projects" };

export default function VendorLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4">
          <Brand label="Vendor" priority />
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto grid max-w-3xl gap-4 px-4 pb-12 pt-4 [overflow-wrap:anywhere]">{children}</main>
    </div>
  );
}
