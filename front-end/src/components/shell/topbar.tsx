"use client";

import { CircleHelp, Menu, PanelLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { NotificationBell } from "@/components/shell/notification-bell";
import { useShellUi } from "@/components/shell/ui-store";
import { UserMenu } from "@/components/shell/user-menu";

export function Topbar() {
  const toggleSidebar = useShellUi((s) => s.toggleSidebar);
  const collapsed = useShellUi((s) => s.sidebarCollapsed);
  const setMobileNavOpen = useShellUi((s) => s.setMobileNavOpen);
  const setPaletteOpen = useShellUi((s) => s.setPaletteOpen);
  const setShortcutsOpen = useShellUi((s) => s.setShortcutsOpen);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface/85 px-3 backdrop-blur-md sm:px-5">
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        aria-label="Open navigation"
        onClick={() => setMobileNavOpen(true)}
      >
        <Menu className="size-5" aria-hidden="true" />
      </Button>
      <Tooltip label={collapsed ? "Expand sidebar  [" : "Collapse sidebar  ["}>
        <Button
          variant="ghost"
          size="icon"
          className="hidden lg:inline-flex"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-pressed={collapsed}
          onClick={toggleSidebar}
        >
          <PanelLeft className="size-[18px] rtl:-scale-x-100" aria-hidden="true" />
        </Button>
      </Tooltip>

      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        aria-keyshortcuts="Meta+K Control+K"
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-input border border-border bg-bg px-3 text-sm text-muted transition-colors hover:border-[color-mix(in_oklab,var(--primary)_40%,var(--border))] hover:bg-surface sm:max-w-sm"
      >
        <Search className="size-4 shrink-0" aria-hidden="true" />
        {/* The accessible name is the visible text (WCAG 2.5.3) plus what the control does. */}
        <span className="flex-1 truncate text-start">
          Jump to…<span className="sr-only"> a page, donor, project or receipt. Shortcut:</span>
        </span>
        <kbd className="hidden rounded border border-border bg-surface px-1.5 font-mono text-[11px] text-muted sm:inline-block">
          Ctrl K
        </kbd>
      </button>

      <div className="ms-auto flex items-center gap-1">
        <Tooltip label="Keyboard shortcuts  ?">
          <Button
            variant="ghost"
            size="icon"
            className="hidden sm:inline-flex"
            aria-label="Keyboard shortcuts"
            onClick={() => setShortcutsOpen(true)}
          >
            <CircleHelp className="size-[18px]" aria-hidden="true" />
          </Button>
        </Tooltip>
        <NotificationBell />
        <ThemeToggle />
        <UserMenu />
      </div>
    </header>
  );
}
