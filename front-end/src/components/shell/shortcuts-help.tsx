"use client";

import { can } from "@/lib/rbac";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NAV_ITEMS } from "@/components/shell/nav";
import { useSession } from "@/components/shell/session-context";
import { useShellUi } from "@/components/shell/ui-store";

function Keys({ children }: { children: string }) {
  return (
    <span className="flex items-center gap-1">
      {children.split(" ").map((key, index) => (
        <kbd
          key={`${key}-${index}`}
          className="inline-flex h-6 min-w-6 items-center justify-center rounded border border-border bg-muted px-1.5 font-mono text-xs"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}

/** The `?` sheet. Loaded on first use (see shell-overlays.tsx). */
export function ShortcutsHelp() {
  const open = useShellUi((s) => s.shortcutsOpen);
  const setOpen = useShellUi((s) => s.setShortcutsOpen);
  const { permissions } = useSession();
  const pages = NAV_ITEMS.filter((item) => !item.permission || can(permissions, item.permission));

  const rows: Array<[string, string]> = [
    ["Open the command palette", "Ctrl K"],
    ["Show this help", "?"],
    ["Collapse or expand the sidebar", "["],
    ...pages.map((item): [string, string] => [`Go to ${item.label}`, `g ${item.shortcut}`]),
    ["Close a dialog or panel", "Esc"],
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>On macOS use ⌘ instead of Ctrl.</DialogDescription>
        </DialogHeader>
        <DialogBody className="pb-6">
          <dl className="divide-y divide-border">
            {rows.map(([label, keys]) => (
              <div key={label} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                <dt>{label}</dt>
                <dd>
                  <Keys>{keys}</Keys>
                </dd>
              </div>
            ))}
          </dl>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
