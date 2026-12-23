import { redirect } from "next/navigation";
import { getVendor } from "@/lib/vendor-auth";
import { VendorLoginForm } from "@/features/vendor-portal/auth-forms";

export const metadata = { title: "Vendor sign in" };

export default async function VendorLoginPage() {
  if (await getVendor()) redirect("/vendor");
  return <VendorLoginForm />;
}
