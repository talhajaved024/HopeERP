import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/lib/problem";

vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "__Host-hope_at=abc; __Host-hope_dat=def; __Host-hope_vat=ghi" }),
  headers: async () => new Headers({ "x-hope-path": "/donors" }),
}));
vi.mock("@/lib/server/api-base", () => ({
  apiBaseUrl: () => "http://api.test/v1",
  ensureRequestId: () => "req-1",
}));

const fetchMock = vi.fn<typeof fetch>();
const limited = (retryAfter: string) =>
  new Response(JSON.stringify({ type: "https://api.hopeclub.org/problems/rate-limited", title: "Too many requests", status: 429 }), {
    status: 429,
    headers: { "content-type": "application/problem+json", "retry-after": retryAfter },
  });
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("apiFetch (server side)", () => {
  it.each([
    ["/vendor-portal/me", "__Host-hope_vat=ghi"],
    ["/donor-portal/me", "__Host-hope_dat=def"],
    ["/vendors", "__Host-hope_at=abc"],
  ])("only sends the expected portal cookies to %s", async (path, expected) => {
    fetchMock.mockResolvedValueOnce(ok());
    await apiFetch(path);
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("cookie")).toBe(expected);
  });

  it("waits out a short rate limit once instead of failing the page", async () => {
    fetchMock.mockResolvedValueOnce(limited("1")).mockResolvedValueOnce(ok());
    const result = apiFetch<{ ok: boolean }>("/donors");
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not hold the page for a long wait, and never retries a write", async () => {
    fetchMock.mockResolvedValueOnce(limited("30"));
    const read = apiFetch("/donors");
    await expect(read).rejects.toMatchObject({ status: 429, retryAfter: 30 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(limited("1"));
    await expect(apiFetch("/donors", { method: "POST", body: {} })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after one retry", async () => {
    fetchMock.mockResolvedValue(limited("1"));
    const result = apiFetch("/donors");
    const settled = expect(result).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(1_000);
    await settled;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
