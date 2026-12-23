import { requireVendor } from "@/lib/vendor-auth";
import { Account } from "@/features/vendor-portal/account";
import { Project } from "@/features/vendor-portal/project";

export const metadata = { title: "Project" };

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const vendor = await requireVendor();
  const { id } = await params;
  return (
    <>
      <Account vendor={vendor} back />
      <Project key={id} vendorId={vendor.vendorId} id={id} />
    </>
  );
}
