import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_VENDOR_ACCESS, VENDOR_API_PREFIX, type VendorSession } from "@hope/shared";
import { apiFetch } from "./api-client";
import { isApiError } from "./problem";

export const getVendor = cache(async () => {
  if (!(await cookies()).has(COOKIE_VENDOR_ACCESS)) return null;
  try {
    return await apiFetch<VendorSession>(VENDOR_API_PREFIX + "/me");
  } catch (error) {
    if (isApiError(error) && error.status === 401) return null;
    throw error;
  }
});

export async function requireVendor() {
  const vendor = await getVendor();
  if (!vendor) redirect("/vendor/login");
  return vendor;
}
