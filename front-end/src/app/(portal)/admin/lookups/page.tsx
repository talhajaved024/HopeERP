import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LookupsView } from "@/features/lookups/components/lookups-view";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/rbac";

export const metadata: Metadata = { title: "Lookups" };

export default async function AdminLookupsPage() {
  // The page never renders without `settings:manage` (the API enforces it again on every call).
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "settings:manage")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");
  return <LookupsView />;
}
