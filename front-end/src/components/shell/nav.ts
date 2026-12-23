import {
  Banknote,
  FileText,
  FileUp,
  FolderKanban,
  FolderPlus,
  HandCoins,
  Inbox,
  Images,
  ListChecks,
  LayoutDashboard,
  Megaphone,
  Plus,
  ReceiptText,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Split,
  Store,
  UserCog,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@hope/shared";
import { canAll } from "@/lib/rbac";
import { submissionPermissions } from "@/features/submissions/access";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Permission needed to see the entry; omitted = every signed-in user. */
  permission?: Permission | readonly Permission[];
  /** Second key of the `g <key>` go-to shortcut. */
  shortcut: string;
  /** Sidebar section; omitted = the main section. */
  group?: "Admin";
}

export function visiblePages(permissions: readonly Permission[]) {
  return NAV_ITEMS.filter(({ permission }) =>
    !permission || canAll(permissions, typeof permission === "string" ? [permission] : permission));
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, shortcut: "h" },
  { href: "/donors", label: "Donors", icon: Users, permission: "donors:read", shortcut: "d" },
  { href: "/donations", label: "Donations", icon: HandCoins, permission: "donors:read", shortcut: "o" },
  { href: "/donations/submissions", label: "Donor submissions", icon: Inbox, permission: submissionPermissions, shortcut: "s" },
  { href: "/payments", label: "Payments", icon: Banknote, permission: "donors:read", shortcut: "p" },
  { href: "/projects", label: "Projects", icon: FolderKanban, permission: "projects:read", shortcut: "r" },
  { href: "/media-review", label: "Review", icon: Images, permission: "media:review", shortcut: "w" },
  { href: "/vendors", label: "Vendors", icon: Store, permission: "vendors:manage", shortcut: "v" },
  { href: "/allocations", label: "Allocations", icon: Split, permission: "allocations:write", shortcut: "a" },
  { href: "/receipts", label: "Receipts", icon: ReceiptText, permission: "receipts:issue", shortcut: "c" },
  { href: "/reports", label: "Reports", icon: FileText, permission: "reports:generate", shortcut: "t" },
  { href: "/admin/users", label: "Users", icon: UserCog, permission: "users:manage", shortcut: "u", group: "Admin" },
  { href: "/admin/import", label: "Import", icon: FileUp, permission: "settings:manage", shortcut: "i", group: "Admin" },
  { href: "/admin/lookups", label: "Lookups", icon: ListChecks, permission: "settings:manage", shortcut: "k", group: "Admin" },
  { href: "/admin/announcements", label: "Announcements", icon: Megaphone, permission: "announcements:manage", shortcut: "m", group: "Admin" },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText, permission: "audit:read", shortcut: "l", group: "Admin" },
  // Super admins only: security:manage is granted to no other role.
  { href: "/admin/anomalies", label: "Anomalies", icon: ShieldAlert, permission: "security:manage", shortcut: "n", group: "Admin" },
  // Super admins only: roles:manage is granted to no other role.
  { href: "/admin/roles", label: "Roles", icon: ShieldCheck, permission: "roles:manage", shortcut: "e", group: "Admin" },
];

export interface QuickAction {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
  permission: Permission;
}

export const QUICK_ACTIONS: readonly QuickAction[] = [
  {
    href: "/donors?new=true",
    label: "New donor",
    description: "Add a person or organisation",
    icon: UserPlus,
    permission: "donors:write",
  },
  {
    href: "/donations?new=true",
    label: "New donation",
    description: "Record a pledge or gift",
    icon: Plus,
    permission: "donations:write",
  },
  {
    href: "/payments?new=true",
    label: "Record payment",
    description: "Log money received",
    icon: Banknote,
    permission: "payments:write",
  },
  {
    href: "/projects?new=true",
    label: "New project",
    description: "Add a well, solar unit or shelter",
    icon: FolderPlus,
    permission: "projects:write",
  },
  {
    href: "/vendors?new=true",
    label: "New vendor",
    description: "Add a vendor for projects",
    icon: Store,
    permission: "vendors:manage",
  },
];
