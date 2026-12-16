"use client";

import { useEffect, useRef } from "react";
import { can } from "@/lib/rbac";
import { NAV_ITEMS } from "@/components/shell/nav";
import { usePortalNavigate } from "@/components/shell/portal-link";
import { useSession } from "@/components/shell/session-context";
import { useShellUi } from "@/components/shell/ui-store";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.closest("[cmdk-root], [role='dialog'], [role='alertdialog'], [role='menu']") !== null
  );
}

const GO_TIMEOUT_MS = 1200;

/** Global keyboard shortcuts: ⌘/Ctrl+K palette, `?` help, `[` sidebar, `g` + key to navigate. */
export function GlobalShortcuts() {
  const navigate = usePortalNavigate();
  const { permissions } = useSession();
  const goArmedAt = useRef(0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Browser autofill and password managers dispatch synthetic keydown events with no `key`.
      if (typeof event.key !== "string") return;
      const ui = useShellUi.getState();
      const key = event.key.toLowerCase();

      if ((event.metaKey || event.ctrlKey) && !event.altKey && key === "k") {
        event.preventDefault();
        ui.setPaletteOpen(!ui.paletteOpen);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;

      if (event.key === "?") {
        event.preventDefault();
        ui.setShortcutsOpen(true);
        return;
      }
      if (event.key === "[") {
        ui.toggleSidebar();
        return;
      }
      if (key === "g") {
        goArmedAt.current = Date.now();
        return;
      }
      if (Date.now() - goArmedAt.current < GO_TIMEOUT_MS) {
        goArmedAt.current = 0;
        const target = NAV_ITEMS.find(
          (item) => item.shortcut === key && (!item.permission || can(permissions, item.permission)),
        );
        if (target) {
          event.preventDefault();
          navigate(target.href);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, permissions]);

  return null;
}
