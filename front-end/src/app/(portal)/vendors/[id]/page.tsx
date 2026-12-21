import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { idSchema } from "@hope/shared";
import { VendorDetailView } from "@/features/vendors/components/vendor-detail-view";
import { requireVendorAccess } from "../access";

export const metadata: Metadata = { title: "Vendor" };

export default async function VendorPage({ params }: { params: Promise<{ id: string }> }) {
  await requireVendorAccess();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  // Opening a vendor is audited. Only the mounted screen requests the record.
  return <VendorDetailView key={id} id={id} />;
}
