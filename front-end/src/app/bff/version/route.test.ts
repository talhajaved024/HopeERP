import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([undefined, "", "dev", "0abc123"])(
  "reports the local version for APP_VERSION=%s without proxying",
  async (version) => {
    vi.stubEnv("APP_VERSION", version);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ version: version || "dev" });
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each([undefined, "dev", "0abc123"])(
  "embeds the build but only enables deploymentId for a release (%s)",
  async (version) => {
    vi.stubEnv("APP_VERSION", version);
    vi.resetModules();
    const { default: config } = await import("../../../../next.config");
    expect(config.env?.NEXT_PUBLIC_APP_VERSION).toBe(version || "dev");
    expect(config.deploymentId).toBe(version && version !== "dev" ? version : undefined);
  },
);
