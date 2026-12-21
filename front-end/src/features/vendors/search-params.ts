import { createLoader, parseAsBoolean, parseAsStringLiteral } from "nuqs/server";
import { pageCursorParams } from "@/lib/page-cursor";

// Vendor names and codes entered in Search stay out of the address bar.
export const vendorParams = {
  active: parseAsStringLiteral(["true", "false"] as const),
  new: parseAsBoolean.withDefault(false),
  ...pageCursorParams,
};
export const loadVendorParams = createLoader(vendorParams);
