"use client";

import Link from "@/components/shell/portal-link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { stripViewPrefix } from "@/lib/view-as";
import { can } from "@/lib/rbac";
import { Brand } from "@/components/brand";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tooltip } from "@/components/ui/tooltip";
import { NAV_ITEMS, type NavItem } from "@/components/shell/nav";
import { useSession } from "@/components/shell/session-context";
import { useShellUi } from "@/components/shell/ui-store";

function NavLinks({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  // Inside a view the address carries /view-as/<id>; match the portal path under it.
  const pathname = stripViewPrefix(usePathname());
  const { permissions } = useSession();
  const items = NAV_ITEMS.filter((item) => !item.permission || can(permissions, item.permission));

  const renderItem = (item: NavItem) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        const link = (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative flex h-9 items-center gap-3 rounded-input px-3 text-sm font-medium text-sidebar-muted transition-colors outline-offset-[-2px] hover:bg-sidebar-hover hover:text-sidebar-fg",
              active && "bg-sidebar-active text-sidebar-fg",
              collapsed && "justify-center px-0",
            )}
          >
            {active ? (
              <span aria-hidden="true" className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-sky-400" />
            ) : null}
            <Icon
              className={cn("size-[18px] shrink-0 transition-transform duration-150 group-hover:scale-110", active && "text-sky-400")}
              aria-hidden="true"
            />
            <span className={cn(collapsed && "sr-only")}>{item.label}</span>
          </Link>
        );
        return collapsed ? (
          <Tooltip key={item.href} label={item.label} side="right">
            {link}
          </Tooltip>
        ) : (
          link
        );
  };

  const mainItems = items.filter((item) => !item.group);
  const adminItems = items.filter((item) => item.group === "Admin");

  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5 px-3">
      {mainItems.map(renderItem)}
      {adminItems.length > 0 ? (
        <div role="group" aria-label="Admin" className="mt-3 flex flex-col gap-0.5 border-t border-sidebar-border pt-3">
          <p
            aria-hidden="true"
            className={cn("px-3 pb-1 text-[11px] font-semibold tracking-wider text-sidebar-muted uppercase", collapsed && "sr-only")}
          >
            Admin
          </p>
          {adminItems.map(renderItem)}
        </div>
      ) : null}
    </nav>
  );
}

function SidebarFooter({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <p className={cn("shrink-0 px-6 pt-2 pb-5 text-[11px] leading-relaxed text-sidebar-muted", collapsed && "sr-only")}>
      Donor data is confidential.
      <br />
      Activity is recorded in the audit log.
    </p>
  );
}

/** Navy sidebar: fixed rail on desktop, drawer below `lg`. */
export function Sidebar() {
  const collapsed = useShellUi((s) => s.sidebarCollapsed);
  const mobileOpen = useShellUi((s) => s.mobileNavOpen);
  const setMobileOpen = useShellUi((s) => s.setMobileNavOpen);

  return (
    <>
      <aside
        data-collapsed={collapsed || undefined}
        className={cn(
          "sidebar-surface sticky top-0 hidden h-dvh shrink-0 flex-col justify-between text-sidebar-fg transition-[width] duration-200 lg:flex",
          collapsed ? "w-[72px]" : "w-60",
        )}
      >
        {/* Scrolls when the links do not fit the window; the footer below always stays in the panel. */}
        <div className="min-h-0 flex-1 overflow-y-auto pb-3 [scrollbar-width:thin]">
          <div className={cn("flex h-16 items-center px-5", collapsed && "justify-center px-0")}>
            <Link href="/dashboard" className="rounded-input">
              <Brand onDark compact={collapsed} size="md" />
            </Link>
          </div>
          <div className="mt-2">
            <NavLinks collapsed={collapsed} />
          </div>
        </div>
        <SidebarFooter collapsed={collapsed} />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="start"
          className="w-72 max-w-[85vw] justify-between sidebar-surface border-sidebar-border text-sidebar-fg sm:max-w-72 [&>button]:text-sidebar-muted [&>button]:hover:bg-sidebar-hover [&>button]:hover:text-sidebar-fg"
        >
          <div className="min-h-0 flex-1 overflow-y-auto pb-3 [scrollbar-width:thin]">
            <div className="flex h-16 items-center px-5">
              <Brand onDark size="md" />
            </div>
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <SheetDescription className="sr-only">Main sections of the portal</SheetDescription>
            <div className="mt-3">
              <NavLinks onNavigate={() => setMobileOpen(false)} />
            </div>
          </div>
          <SidebarFooter />
        </SheetContent>
      </Sheet>
    </>
  );
}
