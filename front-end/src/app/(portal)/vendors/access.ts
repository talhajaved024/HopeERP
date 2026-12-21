import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { withViewPrefix } from "@/lib/view-as";

export async function requireVendorAccess() {
  const { permissions, viewAs } = await requireSession();
  if (!can(permissions, "vendors:manage")) redirect(withViewPrefix("/dashboard", viewAs?.id));
}
