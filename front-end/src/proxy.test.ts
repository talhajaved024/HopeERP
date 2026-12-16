import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { COOKIE_REFRESH, COOKIE_ACCESS, COOKIE_DONOR_ACCESS, COOKIE_DONOR_REFRESH } from "@hope/shared";
import { refreshSession } from "@/lib/server/refresh-session";
import { proxy } from "./proxy";

vi.mock("@/lib/server/refresh-session", () => ({ refreshSession: vi.fn() }));
afterEach(() => vi.resetAllMocks());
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

it("prefers staff rotation and resumes the donor if the staff session has ended", async () => {
  vi.mocked(refreshSession).mockResolvedValueOnce({ ok: true, setCookies: [] })
    .mockResolvedValueOnce({ ok: false, status: 401, setCookies: ["staff=; Max-Age=0"] });
  const cookies = [...donor, COOKIE_REFRESH];
  expect((await visit("/login", cookies)).headers.get("location")).toBe("https://portal.test/dashboard");
  const fallback = await visit("/login", cookies);
  expect(fallback.headers.get("location")).toBe("https://portal.test/my");
  expect(fallback.headers.get("set-cookie")).toContain("Max-Age=0");
});
