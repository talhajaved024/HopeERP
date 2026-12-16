import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceBusy } from "@/components/shell/service-busy";
import { retryDelay, shouldRetry } from "@/lib/query-client";
import { ApiError } from "@/lib/problem";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
// The logo is a static image import, which the test runner cannot size.
vi.mock("@/components/brand", () => ({ Brand: () => <span>HOPE Club</span> }));

beforeEach(() => {
  refresh.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => vi.useRealTimers());

describe("ServiceBusy", () => {
  it("explains the pause, counts down and tries again by itself", async () => {
    render(<ServiceBusy reason="rate-limited" retryAfter={5} />);
    expect(screen.getByRole("heading", { name: "Lots of activity right now" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing you saved is lost/)).toBeInTheDocument();
    expect(screen.getByText("Trying again in 5 s…")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("can be retried at once, and keeps the wait within sensible bounds", async () => {
    render(<ServiceBusy reason="unavailable" retryAfter={0} />);
    expect(screen.getByRole("heading", { name: "The service is briefly unavailable" })).toBeInTheDocument();
    expect(screen.getByText("Trying again in 3 s…")).toBeInTheDocument();
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole("button", { name: "Try now" }));
    expect(refresh).toHaveBeenCalled();
  });
});

describe("query retries", () => {
  const limited = (retryAfter: number | null) =>
    new ApiError({ type: "https://api.hopeclub.org/problems/rate-limited", title: "Too many requests", status: 429 }, retryAfter);

  it("retry a rate-limited read after the wait the API asked for", () => {
    expect(shouldRetry(0, limited(4))).toBe(true);
    expect(shouldRetry(3, limited(4))).toBe(false);
    const delay = retryDelay(1, limited(4));
    expect(delay).toBeGreaterThanOrEqual(4_000);
    expect(delay).toBeLessThan(5_000);
    expect(retryDelay(1, limited(600))).toBe(30_000);
  });

  it("never retry other client errors", () => {
    expect(shouldRetry(0, new ApiError({ type: "about:blank", title: "Forbidden", status: 403 }))).toBe(false);
  });
});
