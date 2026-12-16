import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AnomaliesView } from "@/features/security/components/anomalies-view";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/rbac";

export const metadata: Metadata = { title: "Anomalies" };

export default async function AnomaliesPage() {
  // Super admins only. Hides the screen; the API re-checks `security:manage` on every request.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "security:manage")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");
  return <AnomaliesView />;
}
