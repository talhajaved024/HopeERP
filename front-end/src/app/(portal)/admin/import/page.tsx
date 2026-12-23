import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ImportView } from "@/features/imports/components/import-view";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/rbac";

export const metadata: Metadata = { title: "Import" };

export default async function ImportPage() {
  // Hides the screen only; the API re-checks `settings:manage` on every request.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "settings:manage")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");
  return <ImportView />;
}
