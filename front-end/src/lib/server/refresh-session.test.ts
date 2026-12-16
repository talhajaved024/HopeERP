import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshSession } from "@/lib/server/refresh-session";

const input = (token: string) => ({
  cookieHeader: `__Host-hope_rt=${token}; __Host-hope_csrf=c`,
  origin: "http://localhost:3200",
  requestId: "req-1",
});

function apiAnswer(status: number, setCookies: string[]): Response {
  const headers = new Headers();
  for (const cookie of setCookies) headers.append("set-cookie", cookie);
  return new Response(null, { status, headers });
}

afterEach(() => vi.unstubAllGlobals());

describe("refreshSession", () => {
  it("shares one API call between requests carrying the same refresh token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(apiAnswer(204, ["__Host-hope_rt=new; Path=/"]));
    vi.stubGlobal("fetch", fetchMock);
    const [a, b] = await Promise.all([refreshSession(input("shared-token")), refreshSession(input("shared-token"))]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ ok: true, setCookies: ["__Host-hope_rt=new; Path=/"] });
    expect(b).toBe(a);
  });

  it("passes on the API's cookie deletions when the session is dead", async () => {
    // Without them the browser would keep presenting a revoked token, and every presentation is
    // reported as a stolen session.
    const cleared = ["__Host-hope_rt=; Max-Age=0; Path=/", "__Host-hope_at=; Max-Age=0; Path=/"];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(apiAnswer(401, cleared)));
    expect(await refreshSession(input("revoked-token"))).toEqual({ ok: false, status: 401, setCookies: cleared });
  });

  it("reports an unreachable API without touching cookies", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    expect(await refreshSession(input("offline-token"))).toEqual({ ok: false, status: 502, setCookies: [] });
  });
});
