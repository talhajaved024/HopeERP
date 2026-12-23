import { requireVendor } from "@/lib/vendor-auth";
import { Account } from "@/features/vendor-portal/account";
import { Projects } from "@/features/vendor-portal/projects";

export const metadata = { title: "My projects" };

export default async function VendorHome() {
  const vendor = await requireVendor();
  return (
    <>
      <Account vendor={vendor} />
      <h1 className="font-display text-xl font-semibold text-heading">My projects</h1>
      <Projects vendorId={vendor.vendorId} />
    </>
  );
}
