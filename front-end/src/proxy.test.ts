import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { COOKIE_VENDOR_ACCESS, COOKIE_VENDOR_REFRESH, COOKIE_REFRESH, COOKIE_ACCESS, COOKIE_DONOR_ACCESS, COOKIE_DONOR_REFRESH } from "@hope/shared";
import { refreshSession } from "@/lib/server/refresh-session";
import { proxy } from "./proxy";

vi.mock("@/lib/server/refresh-session", () => ({ refreshSession: vi.fn() }));
afterEach(() => vi.resetAllMocks());
const vendor = [COOKIE_VENDOR_REFRESH, COOKIE_VENDOR_ACCESS];
const donor = [COOKIE_DONOR_REFRESH, COOKIE_DONOR_ACCESS];
function visit(path: string, cookies: string[]) {
  return proxy(
    new NextRequest("https://portal.test" + path, {
      headers: { cookie: cookies.map((name) => name + "=test").join("; ") },
    }),
  );
}
it.each(["/", "/login"])("sends only donor sessions to /my from %s", async (path) => {
  expect((await visit(path, donor)).headers.get("location")).toBe("https://portal.test/my");
  const both = await visit(path, [...donor, COOKIE_REFRESH, COOKIE_ACCESS]);
  expect(both.headers.get("x-middleware-next")).toBe("1");
  expect(refreshSession).not.toHaveBeenCalled();
});
it.each(["/", "/login"])("renews donor cookies before redirecting from %s", async (path) => {
  vi.mocked(refreshSession).mockResolvedValue({ ok: true, setCookies: ["fresh=yes; HttpOnly"] });
  const response = await visit(path, [COOKIE_DONOR_REFRESH]);
  expect(refreshSession).toHaveBeenCalledWith(expect.anything(), "donor");
  expect(response.headers.get("location")).toBe("https://portal.test/my");
  expect(response.headers.get("set-cookie")).toContain("fresh=yes");
});
it("clears a dead donor session without sending it home", async () => {
  vi.mocked(refreshSession).mockResolvedValue({ ok: false, status: 401, setCookies: ["dead=; Max-Age=0"] });
  const response = await visit("/login", [COOKIE_DONOR_REFRESH]);
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
});
it("keeps public invites accessible and staff routes protected", async () => {
  expect((await visit("/accept-invite", [])).headers.get("x-middleware-next")).toBe("1");
  expect((await visit("/dashboard", donor)).headers.get("location")).toMatch(/\/login/);
});

it.each(["/vendor", "/vendor/projects/id"])("guards %s even with both other sessions", async path => {
  const others = [...donor, COOKIE_REFRESH, COOKIE_ACCESS];
  expect((await visit(path, others)).headers.get("location")).toBe("https://portal.test/vendor/login");
  expect((await visit(path, [...others, ...vendor])).headers.get("x-middleware-next")).toBe("1");
  expect(refreshSession).not.toHaveBeenCalled();
});

it("does not use vendor credentials for staff or donors, or require them for public vendor forms", async () => {
  expect((await visit("/vendors", vendor)).headers.get("location")).toMatch(/\/login/);
  expect((await visit("/my", vendor)).headers.get("location")).toMatch(/as=donor/);
  for (const path of ["/vendor/login", "/vendor/setup"])
    expect((await visit(path, [COOKIE_REFRESH, ...donor])).headers.get("x-middleware-next")).toBe("1");
  expect(refreshSession).not.toHaveBeenCalled();
});

it.each([["/vendor", "vendor"], ["/vendor/login", "vendor"], ["/my", "donor"], ["/vendors", "staff"]])(
  "rotates only the matching session on %s", async (path, area) => {
    vi.mocked(refreshSession).mockResolvedValue({ ok: true, setCookies: ["fresh=yes; HttpOnly"] });
    const response = await visit(path, [COOKIE_REFRESH, COOKIE_DONOR_REFRESH, COOKIE_VENDOR_REFRESH]);
    expect(refreshSession).toHaveBeenCalledExactlyOnceWith(expect.anything(), area);
    expect(response.headers.get("x-middleware-request-cookie")).toContain("fresh=yes");
    const expected = area === "vendor" ? COOKIE_VENDOR_REFRESH : area === "donor" ? COOKIE_DONOR_REFRESH : COOKIE_REFRESH;
    expect(vi.mocked(refreshSession).mock.calls[0]?.[0].cookieHeader).toBe(expected + "=test");
  },
);

it("does not rotate a speculative vendor visit and clears a revoked session on the real navigation", async () => {
  const request = new NextRequest("https://portal.test/vendor", { headers: { cookie: COOKIE_VENDOR_REFRESH + "=test", purpose: "prefetch" } });
  expect((await proxy(request)).status).toBe(401);
  expect(refreshSession).not.toHaveBeenCalled();
  vi.mocked(refreshSession).mockResolvedValue({ ok: false, status: 401, setCookies: [COOKIE_VENDOR_REFRESH + "=; Max-Age=0"] });
  const response = await visit("/vendor", [COOKIE_VENDOR_REFRESH, ...donor, COOKIE_REFRESH]);
  expect(response.headers.get("location")).toBe("https://portal.test/vendor/login");
  expect(response.headers.get("set-cookie")).toContain(COOKIE_VENDOR_REFRESH + "=;");
});

it("prefers staff rotation and resumes the donor if the staff session has ended", async () => {
  vi.mocked(refreshSession).mockResolvedValueOnce({ ok: true, setCookies: [] })
    .mockResolvedValueOnce({ ok: false, status: 401, setCookies: ["staff=; Max-Age=0"] });
  const cookies = [...donor, COOKIE_REFRESH];
  expect((await visit("/login", cookies)).headers.get("location")).toBe("https://portal.test/dashboard");
  const fallback = await visit("/login", cookies);
  expect(fallback.headers.get("location")).toBe("https://portal.test/my");
  expect(fallback.headers.get("set-cookie")).toContain("Max-Age=0");
});
