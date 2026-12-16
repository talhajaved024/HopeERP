import { describe, expect, it } from "vitest";
import { buildCsp, securityHeaders } from "@/lib/csp";
import { readCookie } from "@/lib/csrf";
import { ApiError, parseRetryAfter, problemSlug, toProblem } from "@/lib/problem";
import { mergeCookieHeader } from "@/lib/set-cookie";

describe("buildCsp", () => {
  const prod = buildCsp({ nonce: "abc123", isDev: false });
  const dev = buildCsp({ nonce: "abc123", isDev: true });

  it("is a strict nonce policy in production", () => {
    expect(prod).toContain("default-src 'self'");
    expect(prod).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(prod).toContain("style-src 'self' 'nonce-abc123'");
    expect(prod).toContain("connect-src 'self';");
    expect(prod).toContain("object-src 'none'");
    expect(prod).toContain("base-uri 'none'");
    expect(prod).toContain("frame-ancestors 'none'");
    expect(prod).toContain("form-action 'self'");
    expect(prod).toContain("upgrade-insecure-requests");
    expect(prod).not.toContain("unsafe-eval");
    expect(prod).not.toContain("ws:");
  });

  it("never allows inline scripts, and no inline <style> elements in production", () => {
    for (const policy of [prod, dev]) {
      expect(policy.split("; ").find((d) => d.startsWith("script-src"))).not.toContain("unsafe-inline");
    }
    expect(prod.split("; ").find((d) => d.startsWith("style-src "))).toBe("style-src 'self' 'nonce-abc123'");
  });

  it("relaxes only what Next dev needs", () => {
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain("connect-src 'self' ws:");
    expect(dev).toContain("style-src 'self' 'unsafe-inline';");
    expect(dev).not.toContain("upgrade-insecure-requests");
  });

  it("adds the storage host to img-src when configured", () => {
    expect(buildCsp({ nonce: "n", isDev: false, storageHost: "https://files.example.org" })).toContain(
      "img-src 'self' blob: data: https://files.example.org",
    );
  });

  it("sends HSTS only outside development", () => {
    expect(securityHeaders(false)["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(securityHeaders(true)["Strict-Transport-Security"]).toBeUndefined();
    expect(securityHeaders(true)["X-Content-Type-Options"]).toBe("nosniff");
  });
});

describe("mergeCookieHeader", () => {
  it("overrides rotated cookies and keeps the others", () => {
    const merged = mergeCookieHeader("__Host-hope_rt=old; theme=dark; __Host-hope_csrf=c1", [
      "__Host-hope_at=new-access; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=900",
      "__Host-hope_rt=new-refresh; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800",
      "__Host-hope_csrf=c2; Path=/; Secure; SameSite=Lax",
    ]);
    expect(readCookie(merged, "__Host-hope_at")).toBe("new-access");
    expect(readCookie(merged, "__Host-hope_rt")).toBe("new-refresh");
    expect(readCookie(merged, "__Host-hope_csrf")).toBe("c2");
    expect(readCookie(merged, "theme")).toBe("dark");
  });

  it("drops cookies the API cleared", () => {
    const merged = mergeCookieHeader("__Host-hope_at=a; __Host-hope_rt=r", [
      "__Host-hope_at=; Path=/; Max-Age=0",
      "__Host-hope_rt=x; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    ]);
    expect(merged).toBe("");
  });

  it("keeps '=' inside values intact", () => {
    expect(readCookie(mergeCookieHeader("", ["t=YWJj==; Path=/"]), "t")).toBe("YWJj==");
  });
});

describe("problem helpers", () => {
  it("extracts the slug from the problem type", () => {
    expect(problemSlug({ type: "https://api.hopeclub.org/problems/payment-exceeds-donation" })).toBe("payment-exceeds-donation");
    expect(problemSlug({ type: "about:blank" })).toBe("about:blank");
    expect(new ApiError({ type: "https://api.hopeclub.org/problems/conflict", title: "Conflict", status: 409 }).slug).toBe("conflict");
  });

  it("normalises unknown error bodies", () => {
    expect(toProblem(503, null)).toMatchObject({ status: 503, title: "Service unavailable" });
    expect(toProblem(422, { title: "Validation failed", errors: [{ path: "a", message: "b" }, { nope: 1 }] }).errors).toEqual([
      { path: "a", message: "b" },
    ]);
  });

  it("parses Retry-After seconds and dates", () => {
    expect(parseRetryAfter("30")).toBe(30);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
  });
});
