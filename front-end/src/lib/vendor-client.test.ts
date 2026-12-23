import { afterEach, expect, it, vi } from "vitest";
import { COOKIE_CSRF, COOKIE_DONOR_CSRF, COOKIE_VENDOR_CSRF, CSRF_HEADER, IDEMPOTENCY_HEADER } from "@hope/shared";
import { vendorRequest } from "./vendor-client";

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of [COOKIE_CSRF, COOKIE_DONOR_CSRF, COOKIE_VENDOR_CSRF])
    document.cookie = key + "=; Secure; Path=/; Max-Age=0";
});

it("shares vendor renewal across expired requests and retries with fresh vendor CSRF and the same key", async () => {
  for (const key of [COOKIE_CSRF, COOKIE_DONOR_CSRF, COOKIE_VENDOR_CSRF])
    document.cookie = key + "=old-" + key + "; Secure; Path=/";
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockImplementationOnce(async () => {
      document.cookie = COOKIE_VENDOR_CSRF + "=new; Secure; Path=/";
      return new Response(null, { status: 204 });
    })
    .mockImplementation(async () => Response.json({}));
  vi.stubGlobal("fetch", send);
  const add = () => vendorRequest("/projects/p/families", { method: "POST", idempotencyKey: "key" });
  await Promise.all([add(), add()]);
  expect(send).toHaveBeenCalledTimes(5);
  expect(send.mock.calls[2]?.[0]).toBe("/bff/vendor-portal/auth/refresh");
  for (const [i, [, init]] of send.mock.calls.entries()) {
    const headers = new Headers(init?.headers);
    expect(headers.get(CSRF_HEADER)).toBe(i < 3 ? "old-" + COOKIE_VENDOR_CSRF : "new");
    if (i !== 2) expect(headers.get(IDEMPOTENCY_HEADER)).toBe("key");
  }
});

it.each(["/auth/login", "/auth/setup/check", "/auth/setup"])("never replays %s", async path => {
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", send);
  await expect(vendorRequest(path, { method: "POST" })).rejects.toMatchObject({ status: 401 });
  expect(send).toHaveBeenCalledOnce();
});
