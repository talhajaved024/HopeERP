import type { Campaign } from "@hope/shared";
import { bffGet } from "@/lib/bff-client";

export const campaignKeys = {
  all: ["campaigns"] as const,
};

export const fetchCampaigns = (signal?: AbortSignal) =>
  bffGet<{ data: Campaign[] }>("/campaigns", signal);
