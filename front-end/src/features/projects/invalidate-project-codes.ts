import type { QueryClient } from "@tanstack/react-query";
import { projectKeys } from "@/features/projects/api";
import { vendorKeys } from "@/features/vendors/api";

/** A donor's first allocation may change the displayed code. Only the server knows the new one. */
export function invalidateProjectCodes(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: projectKeys.all }),
    client.invalidateQueries({ queryKey: vendorKeys.details() }),
    client.invalidateQueries({ queryKey: ["search"] }),
  ]);
}
