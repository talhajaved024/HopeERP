"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { Vendor } from "@hope/shared";
import { projectKeys } from "@/features/projects/api";
import { vendorKeys } from "./api";

// Only keep the current screen's images. Refresh before the five-minute expiry.
export const imageQueryOptions = { gcTime: 0, refetchInterval: 270_000 };

export function useVendorSaved() {
  const client = useQueryClient();
  return async (saved: Vendor) => {
    // PATCH returns the whole record. Don't log an extra VIEW just to refresh it.
    const key = vendorKeys.detail(saved.id);
    if (client.getQueryState(key)) {
      await client.cancelQueries({ queryKey: key });
      client.setQueriesData({ queryKey: key }, saved);
    }
    await Promise.all([
      client.invalidateQueries({ queryKey: vendorKeys.access(saved.id) }),
      client.invalidateQueries({ queryKey: vendorKeys.lists() }),
      client.invalidateQueries({ queryKey: vendorKeys.options }),
      client.invalidateQueries({ queryKey: projectKeys.all }),
    ]);
  };
}
