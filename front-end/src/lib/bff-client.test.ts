import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_CSRF } from "@hope/shared";
import { ApiError, bff, bffDelete, bffGet, bffPatch, bffPost, browserNavigation, refreshSession } from "@/lib/bff-client";

type FetchArgs = [input: string, init: RequestInit];

const fetchMock = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": status >= 400 ? "application/problem+json" : "application/json", ...headers },
  });
}

const unauthorized = () =>
  json(401, { type: "https://api.hopeclub.org/problems/unauthorized", title: "Not signed in", status: 401 });

function callsTo(path: string): FetchArgs[] {
  return (fetchMock.mock.calls as FetchArgs[]).filter(([url]) => url === path);
}

function headersOf(call: FetchArgs | undefined): Headers {
  return new Headers(call?.[1].headers);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  document.cookie = `${COOKIE_CSRF}=csrf-token-123; Secure; Path=/`;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("bff — requests", () => {
  it("calls the portal's own /bff prefix and returns parsed JSON", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { data: [], nextCursor: null }));
    const result = await bffGet<{ data: unknown[] }>("/donors?search=khan");

    expect(result).toEqual({ data: [], nextCursor: null });
    const [url, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toBe("/bff/donors?search=khan");
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
  });

  it("does not send the CSRF header on reads", async () => {
    fetchMock.mockResolvedValueOnce(json(200, {}));
    await bffGet("/donors");
    expect(headersOf(fetchMock.mock.calls[0] as FetchArgs).has("x-csrf-token")).toBe(false);
  });

  it.each([
    ["POST", () => bffPost("/donors", { fullName: "Ayesha Khan" })],
    ["PATCH", () => bffPatch("/donors/1", { city: "Lahore" })],
    ["DELETE", () => bffDelete("/donors/1")],
  ])("sends the CSRF cookie as x-csrf-token on %s", async (method, run) => {
    fetchMock.mockResolvedValueOnce(method === "DELETE" ? new Response(null, { status: 204 }) : json(200, {}));
    await run();

    const call = fetchMock.mock.calls[0] as FetchArgs;
    expect(call[1].method).toBe(method);
    expect(headersOf(call).get("x-csrf-token")).toBe("csrf-token-123");
  });

  it("serialises the body as JSON and forwards the idempotency key", async () => {
    fetchMock.mockResolvedValueOnce(json(201, { id: "d1" }));
    await bffPost("/donations", { amount: "150000.00" }, { idempotencyKey: "key-1" });

    const call = fetchMock.mock.calls[0] as FetchArgs;
    expect(call[1].body).toBe(JSON.stringify({ amount: "150000.00" }));
    expect(headersOf(call).get("content-type")).toBe("application/json");
    expect(headersOf(call).get("idempotency-key")).toBe("key-1");
  });

  it("returns undefined for 204", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(bffDelete("/donors/1")).resolves.toBeUndefined();
  });
});

describe("bff — errors", () => {
  it("throws ApiError carrying the RFC 9457 problem", async () => {
    fetchMock.mockResolvedValueOnce(
      json(422, {
        type: "https://api.hopeclub.org/problems/validation-failed",
        title: "Validation failed",
        status: 422,
        errors: [{ path: "amount", message: "Enter an amount" }],
      }),
    );

    const error = await bffPost("/donations", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(422);
    expect(apiError.slug).toBe("validation-failed");
    expect(apiError.problem.errors).toEqual([{ path: "amount", message: "Enter an amount" }]);
  });

  it("exposes Retry-After on rate limits", async () => {
    fetchMock.mockResolvedValueOnce(
      json(429, { type: "https://api.hopeclub.org/problems/rate-limited", title: "Too many requests", status: 429 }, { "retry-after": "42" }),
    );
    const error = (await bffPost("/auth/login", {}).catch((e: unknown) => e)) as ApiError;
    expect(error.slug).toBe("rate-limited");
    expect(error.retryAfter).toBe(42);
  });

  it("maps a network failure to a problem instead of leaking a TypeError", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const error = (await bffGet("/donors").catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.slug).toBe("network");
  });

  it("survives a non-JSON error body", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }));
    const error = (await bffGet("/donors").catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(502);
    expect(error.problem.title).toBe("Service unavailable");
  });
});

describe("bff — 401 handling", () => {
  it("refreshes once, then retries the original request once", async () => {
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(new Response(null, { status: 204 })) // POST /bff/auth/refresh
      .mockResolvedValueOnce(json(200, { ok: true }));

    await expect(bffGet("/donors")).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(callsTo("/bff/donors")).toHaveLength(2);
    const refreshCalls = callsTo("/bff/auth/refresh");
    expect(refreshCalls).toHaveLength(1);
    expect(refreshCalls[0]?.[1].method).toBe("POST");
    expect(headersOf(refreshCalls[0]).get("x-csrf-token")).toBe("csrf-token-123");
  });

  it("is single-flight: concurrent 401s share ONE refresh call", async () => {
    let refreshes = 0;
    let authed = false;
    fetchMock.mockImplementation(async (url) => {
      if (url === "/bff/auth/refresh") {
        refreshes += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        authed = true;
        return new Response(null, { status: 204 });
      }
      return authed ? json(200, { url }) : unauthorized();
    });

    const results = await Promise.all([bffGet("/donors"), bffGet("/donations"), bffGet("/payments")]);

    expect(refreshes).toBe(1);
    expect(results).toEqual([{ url: "/bff/donors" }, { url: "/bff/donations" }, { url: "/bff/payments" }]);
  });

  it("redirects to /login?next=… and throws when the refresh fails", async () => {
    const assign = vi.spyOn(browserNavigation, "assign").mockImplementation(() => undefined);
    window.history.replaceState(null, "", "/donors?q=khan");
    fetchMock.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized());

    const error = await bffGet("/donors").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2); // original + refresh, no retry
    expect(assign).toHaveBeenCalledExactlyOnceWith("/login?next=%2Fdonors%3Fq%3Dkhan");
  });

  it("sends a session that lacks required two-step verification to sign in again, with the reason", async () => {
    const assign = vi.spyOn(browserNavigation, "assign").mockImplementation(() => undefined);
    window.history.replaceState(null, "", "/donors");
    fetchMock.mockResolvedValueOnce(
      json(403, { type: "https://api.hopeclub.org/problems/mfa-required", title: "Two-step verification required", status: 403 }),
    );

    const error = await bffGet("/donors").catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe("mfa-required");
    expect(callsTo("/bff/auth/refresh")).toHaveLength(0);
    expect(assign).toHaveBeenCalledExactlyOnceWith("/login?next=%2Fdonors&reason=two-step");
  });

  it("does not redirect on an ordinary 403 (a missing permission)", async () => {
    const assign = vi.spyOn(browserNavigation, "assign").mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce(json(403, { type: "https://api.hopeclub.org/problems/forbidden", title: "Forbidden", status: 403 }));
    await expect(bffGet("/donors")).rejects.toBeInstanceOf(ApiError);
    expect(assign).not.toHaveBeenCalled();
  });

  it("does not loop: a retry that is still 401 redirects without a second refresh", async () => {
    const assign = vi.spyOn(browserNavigation, "assign").mockImplementation(() => undefined);
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(unauthorized());

    await expect(bffGet("/donors")).rejects.toBeInstanceOf(ApiError);
    expect(callsTo("/bff/auth/refresh")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("treats a 401 from the login endpoint as an answer, not an expired session", async () => {
    const assign = vi.spyOn(browserNavigation, "assign").mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce(unauthorized());

    await expect(bff("/auth/login", { method: "POST", body: { email: "a@b.co", password: "x" } })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
  });

  it("serialises refreshes across tabs with the Web Locks API when available", async () => {
    const request = vi.fn(async (_name: string, callback: () => Promise<boolean>) => callback());
    vi.stubGlobal("navigator", { ...navigator, locks: { request } });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(refreshSession()).resolves.toBe(true);
    expect(request).toHaveBeenCalledExactlyOnceWith("hope-auth-refresh", expect.any(Function));
    expect(callsTo("/bff/auth/refresh")).toHaveLength(1);
  });

  it("skips the network call when another tab refreshed while this one waited for the lock", async () => {
    const request = vi.fn(async (_name: string, callback: () => Promise<boolean>) => {
      // Simulates the other tab finishing its rotation while we queued for the lock.
      window.localStorage.setItem("hope.session.refreshed-at", String(Date.now() + 1));
      return callback();
    });
    vi.stubGlobal("navigator", { ...navigator, locks: { request } });

    await expect(refreshSession()).resolves.toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
