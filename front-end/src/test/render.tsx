import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, type RenderResult } from "@testing-library/react";
import { LookupsProvider } from "@/components/shell/lookups-context";
import { TEST_LOOKUPS } from "@/test/lookups";

/**
 * Renders with a fresh TanStack Query client (no retries, so failures surface immediately) and
 * the lookup lists the portal layout normally provides.
 */
export function renderWithQuery(ui: ReactElement): RenderResult {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LookupsProvider lookups={TEST_LOOKUPS}>{ui}</LookupsProvider>
    </QueryClientProvider>,
  );
}
