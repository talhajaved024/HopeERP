import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AnnouncementsView } from "@/features/announcements/components/announcements-view";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/rbac";

export const metadata: Metadata = { title: "Announcements" };

export default async function AdminAnnouncementsPage() {
  // Super admins and administrators. Hides the screen; the API re-checks `announcements:manage` on every call.
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "announcements:manage")) redirect(viewAs ? `/view-as/${viewAs.id}/dashboard` : "/dashboard");
  return <AnnouncementsView />;
}
