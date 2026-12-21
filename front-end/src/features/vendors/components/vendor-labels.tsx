import type { VendorMissing, VendorRef } from "@hope/shared";
import { CodeText } from "@/components/ui/code-text";
import { ToneBadge } from "@/components/ui/status-badge";

const labels: Record<VendorMissing, string> = {
  photo: "picture",
  cnic_front: "CNIC front",
  cnic_back: "CNIC back",
  bank: "bank details",
};
export function VendorDetailsStatus({ missing }: { missing: VendorMissing[] }) {
  if (!missing.length) return <ToneBadge label="Complete" tone="success" />;
  const list = missing.map((key) => labels[key]).join(", ");
  return (
    <span className="text-xs">
      <span className="font-medium text-muted">Missing </span>
      {list}
    </span>
  );
}

export function VendorLabel({ vendor }: { vendor: VendorRef }) {
  return (
    <span className="inline-flex max-w-full items-baseline gap-1">
      <span className="truncate">{vendor.name}</span> ·{" "}
      <CodeText className="shrink-0">{vendor.vendorCode}</CodeText>
    </span>
  );
}
