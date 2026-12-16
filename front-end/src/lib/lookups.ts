import "server-only";
import { cache } from "react";
import type { Lookups } from "@hope/shared";
import { apiFetch } from "@/lib/api-client";

/** GET /v1/lookups for the current request (deduplicated with React `cache()`). */
export const getLookups = cache((): Promise<Lookups> => apiFetch<Lookups>("/lookups"));
