import type * as ReactQuery from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

// The server side of `getQueryClient` (one client per request).
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactQuery>()),
  isServer: true,
}));

const { getQueryClient } = await import("@/lib/query-client");

describe("query client on the server", () => {
  it("schedules no garbage-collection timer, so a request's data is freed with the request", async () => {
    vi.useFakeTimers();
    try {
      const client = getQueryClient();
      await client.prefetchQuery({ queryKey: ["donors"], queryFn: () => Promise.resolve({ data: [] }) });
      expect(client.getQueryCache().find({ queryKey: ["donors"] })?.gcTime).toBe(Infinity);
      // A pending 5-minute timer would keep the client, and the page's data, in memory.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives every request its own client", () => {
    expect(getQueryClient()).not.toBe(getQueryClient());
  });
});
