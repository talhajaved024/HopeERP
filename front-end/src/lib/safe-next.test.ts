import { describe, expect, it } from "vitest";
import { loginUrl, nextOrDefault, sanitizeNext } from "@/lib/safe-next";

describe("sanitizeNext", () => {
  it("accepts same-origin relative paths, keeping query and hash", () => {
    expect(sanitizeNext("/dashboard")).toBe("/dashboard");
    expect(sanitizeNext("/donors?q=khan&city=Lahore")).toBe("/donors?q=khan&city=Lahore");
    expect(sanitizeNext("/donations/7b1c#payments")).toBe("/donations/7b1c#payments");
  });

  it.each([
    ["protocol-relative", "//evil.example"],
    ["protocol-relative with path", "//evil.example/dashboard"],
    ["backslash trick", "/\\evil.example"],
    ["backslash later in the path", "/dashboard\\..\\evil"],
    ["absolute http", "http://evil.example/"],
    ["absolute https", "https://evil.example/dashboard"],
    ["javascript scheme", "javascript:alert(1)"],
    ["data scheme", "data:text/html,hi"],
    ["no leading slash", "dashboard"],
    ["empty", ""],
    ["tab smuggling", "/\t/evil.example"],
    ["newline smuggling", "/dashboard\n//evil.example"],
    ["triple slash", "///evil.example"],
  ])("rejects %s", (_name, value) => {
    expect(sanitizeNext(value)).toBeNull();
  });

  it("rejects non-strings and oversized values", () => {
    expect(sanitizeNext(null)).toBeNull();
    expect(sanitizeNext(undefined)).toBeNull();
    expect(sanitizeNext(`/${"a".repeat(3000)}`)).toBeNull();
  });

  it("never sends the user back into the auth screens or internal endpoints", () => {
    expect(sanitizeNext("/login")).toBeNull();
    expect(sanitizeNext("/login?next=/login")).toBeNull();
    expect(sanitizeNext("/mfa")).toBeNull();
    expect(sanitizeNext("/bff/auth/logout")).toBeNull();
    expect(sanitizeNext("/_next/static/x.js")).toBeNull();
  });

  it("normalises dot segments so they cannot escape to an internal path", () => {
    expect(sanitizeNext("/donors/../bff/auth/logout")).toBeNull();
    expect(sanitizeNext("/donors/./x")).toBe("/donors/x");
  });
});

describe("nextOrDefault / loginUrl", () => {
  it("falls back to the dashboard", () => {
    expect(nextOrDefault("//evil.example")).toBe("/dashboard");
    expect(nextOrDefault(null)).toBe("/dashboard");
    expect(nextOrDefault("/payments")).toBe("/payments");
  });

  it("builds the login URL with an encoded, sanitised next", () => {
    expect(loginUrl("/donors?q=a b")).toBe("/login?next=%2Fdonors%3Fq%3Da%2520b");
    expect(loginUrl("https://evil.example")).toBe("/login");
    // The reason the login screen explains (two-step verification now required).
    expect(loginUrl("/donors", "two-step")).toBe("/login?next=%2Fdonors&reason=two-step");
    expect(loginUrl("https://evil.example", "two-step")).toBe("/login?reason=two-step");
    expect(loginUrl(null)).toBe("/login");
  });
});
