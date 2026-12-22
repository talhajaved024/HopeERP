import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { canAll } from "@/lib/rbac";
import { submissionPermissions } from "@/features/submissions/access";

export async function requireSubmissionAccess() {
  const { permissions, viewAs } = await requireSession();
  if (!canAll(permissions, submissionPermissions))
    redirect(viewAs ? "/view-as/" + viewAs.id + "/dashboard" : "/dashboard");
}
