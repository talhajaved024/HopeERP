import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RolesView } from "@/features/roles/components/roles-view";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/rbac";

export const metadata: Metadata = { title: "Roles" };

export default async function AdminRolesPage() {
  // Super admins only (`roles:manage`); the API enforces it again on every call.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "roles:manage"))
    redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");
  return <RolesView />;
}
