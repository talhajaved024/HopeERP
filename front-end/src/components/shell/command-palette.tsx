"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { FolderKanban, Keyboard, Monitor, Moon, ReceiptText, Search, Sun, Users } from "lucide-react";
import { useTheme } from "next-themes";
import type { SearchResults } from "@hope/shared";
import { bffGet } from "@/lib/bff-client";
import { useDebouncedValue } from "@/lib/hooks";
import { can } from "@/lib/rbac";
import { toQueryString } from "@/lib/utils";
import { Dialog, DialogContent, DialogSrOnly } from "@/components/ui/dialog";
import { NAV_ITEMS, QUICK_ACTIONS } from "@/components/shell/nav";
import { useLookups } from "@/components/shell/lookups-context";
import { usePortalNavigate } from "@/components/shell/portal-link";
import { useReadOnly, useSession } from "@/components/shell/session-context";
import { useShellUi } from "@/components/shell/ui-store";

const itemClass =
  "flex min-h-9 cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 text-sm outline-none data-[selected=true]:bg-muted [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted data-[selected=true]:[&_kbd]:text-fg data-[selected=true]:[&_span.text-muted]:text-fg";
// ^ On the highlighted row the grey hints sit on a grey background: full-strength text keeps them at AA contrast.
const groupClass =
  "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted [&_[cmdk-group-heading]]:uppercase";

const MIN_SEARCH = 2;
const SEARCH_DEBOUNCE_MS = 250;

/** ⌘K palette: jump to a page, run an action, or find a donor, project or receipt (`GET /search`). */
export function CommandPalette() {
  const navigate = usePortalNavigate();
  const { permissions } = useSession();
  const readOnly = useReadOnly();
  const { statusLabel } = useLookups();
  const { setTheme } = useTheme();
  const open = useShellUi((s) => s.paletteOpen);
  const setOpen = useShellUi((s) => s.setPaletteOpen);
  const setShortcutsOpen = useShellUi((s) => s.setShortcutsOpen);

  // Debounced, cancellable record search (docs/01-frontend.md §7): one request per pause in typing.
  const [input, setInput] = useState("");
  const term = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  const search = useQuery({
    queryKey: ["search", term],
    queryFn: ({ signal }) => bffGet<SearchResults>(`/search${toQueryString({ q: term })}`, signal),
    enabled: open && term.length >= MIN_SEARCH,
    placeholderData: keepPreviousData,
  });
  const results = term.length >= MIN_SEARCH ? search.data : undefined;
  const searching = input.trim().length >= MIN_SEARCH && (search.isFetching || input.trim() !== term);

  const run = (action: () => void) => {
    setOpen(false);
    setInput("");
    action();
  };

  const pages = NAV_ITEMS.filter((item) => !item.permission || can(permissions, item.permission));
  const actions = readOnly ? [] : QUICK_ACTIONS.filter((action) => can(permissions, action.permission));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent hideClose size="md" className="overflow-hidden sm:self-start sm:mt-[12vh]">
        <DialogSrOnly title="Command palette" description="Type to filter pages and actions, then press Enter." />
        <Command label="Command palette" loop>
          <div className="flex items-center gap-2.5 border-b border-border px-4">
            <Search className="size-4 shrink-0 text-muted" aria-hidden="true" />
            <Command.Input
              autoFocus
              value={input}
              onValueChange={setInput}
              placeholder="Search donors, projects, receipts, or type a page…"
              className="h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-muted-fg/80"
            />
            <kbd className="rounded border border-border px-1.5 font-mono text-[11px] text-muted">Esc</kbd>
          </div>
          <Command.List className="max-h-[min(60dvh,24rem)] overflow-y-auto p-1.5">
            <Command.Empty className="px-3 py-8 text-center text-sm text-muted">
              {searching ? "Searching…" : "Nothing matches."}
            </Command.Empty>

            {/* Records from GET /search. `value` carries the typed text so cmdk keeps server matches (e.g. fuzzy names). */}
            {results && results.donors.length > 0 ? (
              <Command.Group heading="Donors" className={groupClass}>
                {results.donors.map((donor) => (
                  <Command.Item
                    key={donor.id}
                    value={`${term} ${donor.fullName} ${donor.donorCode}`}
                    onSelect={() => run(() => navigate(`/donors/${donor.id}`))}
                    className={itemClass}
                  >
                    <Users aria-hidden="true" />
                    <span className="flex-1 truncate">{donor.fullName}</span>
                    <span className="font-mono text-xs text-muted">{donor.donorCode}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}
            {results && results.projects.length > 0 ? (
              <Command.Group heading="Projects" className={groupClass}>
                {results.projects.map((project) => (
                  <Command.Item
                    key={project.id}
                    value={`project ${project.id}`}
                    keywords={[term, project.title, project.projectCode]}
                    onSelect={() => run(() => navigate(`/projects/${project.id}`))}
                    className={itemClass}
                  >
                    <FolderKanban aria-hidden="true" />
                    <span className="flex-1 truncate">{project.title}</span>
                    <span className="hidden text-xs text-muted sm:inline">{statusLabel(project.status, "project_status")}</span>
                    <span className="font-mono text-xs text-muted">{project.projectCode}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}
            {results && results.receipts.length > 0 ? (
              <Command.Group heading="Receipts" className={groupClass}>
                {results.receipts.map((receipt) => (
                  <Command.Item
                    key={receipt.id}
                    value={`${term} ${receipt.receiptNo} ${receipt.donorName}`}
                    onSelect={() => run(() => navigate(`/receipts?donationId=${receipt.donationId}`))}
                    className={itemClass}
                  >
                    <ReceiptText aria-hidden="true" />
                    <span className="flex-1 truncate">{receipt.donorName}</span>
                    <span className="hidden text-xs text-muted sm:inline">{statusLabel(receipt.status, "receipt_status")}</span>
                    <span className="font-mono text-xs text-muted">{receipt.receiptNo}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading="Go to" className={groupClass}>
              {pages.map(({ href, label, icon: Icon, shortcut }) => (
                <Command.Item key={href} value={`go ${label}`} onSelect={() => run(() => navigate(href))} className={itemClass}>
                  <Icon aria-hidden="true" />
                  <span className="flex-1">{label}</span>
                  <kbd className="font-mono text-[11px] text-muted">g {shortcut}</kbd>
                </Command.Item>
              ))}
            </Command.Group>

            {actions.length > 0 ? (
              <Command.Group heading="Actions" className={groupClass}>
                {actions.map(({ href, label, description, icon: Icon }) => (
                  <Command.Item
                    key={href}
                    value={`${label} ${description}`}
                    onSelect={() => run(() => navigate(href))}
                    className={itemClass}
                  >
                    <Icon aria-hidden="true" />
                    <span className="flex-1">{label}</span>
                    <span className="hidden text-xs text-muted sm:inline">{description}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading="Preferences" className={groupClass}>
              <Command.Item value="theme light" onSelect={() => run(() => setTheme("light"))} className={itemClass}>
                <Sun aria-hidden="true" />
                Light theme
              </Command.Item>
              <Command.Item value="theme dark" onSelect={() => run(() => setTheme("dark"))} className={itemClass}>
                <Moon aria-hidden="true" />
                Dark theme
              </Command.Item>
              <Command.Item value="theme system" onSelect={() => run(() => setTheme("system"))} className={itemClass}>
                <Monitor aria-hidden="true" />
                Match system theme
              </Command.Item>
              <Command.Item
                value="keyboard shortcuts help"
                onSelect={() => run(() => setShortcutsOpen(true))}
                className={itemClass}
              >
                <Keyboard aria-hidden="true" />
                Keyboard shortcuts
              </Command.Item>
            </Command.Group>
          </Command.List>
          <p className="border-t border-border px-4 py-2 text-xs text-muted" aria-live="polite">
            {term.length < MIN_SEARCH
              ? "Type two or more characters to search records."
              : search.isError
                ? "Records couldn't be searched just now."
                : searching
                  ? "Searching records…"
                  : "Showing the top matches of each kind."}
          </p>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
