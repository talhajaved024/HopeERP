import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterAll, beforeAll, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { useAllocate } from "@/features/allocations/hooks/use-allocations";
import { donationKeys } from "@/features/donations/api";
import { useCreateDonation } from "@/features/donations/hooks/use-donations";
import { vendorKeys } from "@/features/vendors/api";
import { normalizeProjectFilters, projectKeys } from "./api";

const endpoint = "https://portal.test/bff";
const server = setupServer(
  http.post(endpoint + "/allocations", () => HttpResponse.json({ id: "allocation" })),
  http.post(endpoint + "/donations", () => HttpResponse.json({ id: "donation" })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());

it.each(["allocation", "new donation"])(
  "refreshes an open project and invalidates the grid, board and related records after %s",
  async (flow) => {
    const client = new QueryClient();
    const id = "10000000-0000-4000-8000-000000000001";
    const filters = normalizeProjectFilters({});
    const keys = [
      projectKeys.list(filters),
      projectKeys.page(filters, null),
      donationKeys.detail("donation"),
      vendorKeys.detail("vendor"),
      ["search", "Water"],
    ];
    for (const key of keys) client.setQueryData(key, { data: [], nextCursor: null });
    let code = "FH001178-026";
    const { result } = renderHook(
      () => ({
        detail: useQuery({
          queryKey: projectKeys.detail(id),
          queryFn: async () => ({ id, projectCode: code }),
        }),
        allocate: useAllocate(),
        create: useCreateDonation("test-key"),
      }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.detail.data?.projectCode).toBe(code));
    code = "FH011178-026";
    await act(async () => {
      if (flow === "allocation")
        await result.current.allocate.mutateAsync({
          donationId: "donation",
          projectId: id,
          amount: "10.00",
        });
      else
        await result.current.create.mutateAsync({
          donorId: "donor",
          donationDate: "2026-12-21",
          currency: "PKR",
          projectId: id,
          amount: "10.00",
        });
    });
    await waitFor(() => expect(result.current.detail.data).toEqual({ id, projectCode: code }));
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  },
);
