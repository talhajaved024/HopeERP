import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isChunkFailure, watchVersion } from "./app-version";

let stop: (() => void) | undefined;
const version = vi.fn();
const chunk = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function tick(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
}

it("checks on start, online and return to visibility, never while hidden, and cleans up", async () => {
  const fetch = vi.fn(async () => Response.json({ version: "b" }));
  vi.stubGlobal("fetch", fetch);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  stop = watchVersion("a", version, chunk);
  window.dispatchEvent(new Event("online"));
  await tick(600_000);
  expect(fetch).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await tick();
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/bff/version",
    expect.objectContaining({ cache: "no-store", credentials: "same-origin" }),
  );
  expect(version).toHaveBeenCalledWith("b");
  window.dispatchEvent(new Event("online"));
  await tick();
  expect(fetch).toHaveBeenCalledTimes(2);
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await tick(600_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  stop?.();
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("online"));
  await tick(600_000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("jitter ranges from 4:30 to 5:30 and is picked again after each check", async () => {
  const fetch = vi.fn(async () => Response.json({ version: "b" }));
  vi.stubGlobal("fetch", fetch);
  const random = vi.spyOn(Math, "random").mockReturnValue(0);
  stop = watchVersion("a", version, chunk);
  random.mockReturnValue(1);
  await tick(269999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  await tick(329999);
  expect(fetch).toHaveBeenCalledTimes(2);
  await tick(1);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("ignores responses overtaken by an online check", async () => {
  let resolve!: (response: Response) => void;
  const slow = new Promise<Response>((done) => {
    resolve = done;
  });
  const fetch = vi
    .fn()
    .mockReturnValueOnce(slow)
    .mockResolvedValueOnce(Response.json({ version: "c" }));
  vi.stubGlobal("fetch", fetch);
  stop = watchVersion("a", version, chunk);
  window.dispatchEvent(new Event("online"));
  await tick();
  resolve(Response.json({ version: "b" }));
  await tick();
  expect(version).toHaveBeenCalledExactlyOnceWith("c");
});

it("only recognizes failed module downloads", () => {
  expect(isChunkFailure(new Error("Failed to fetch"))).toBe(false);
  expect(isChunkFailure(new TypeError("Failed to fetch dynamically imported module: /main.js"))).toBe(true);
  expect(isChunkFailure(new TypeError("Importing a module script failed."))).toBe(true);
  expect(isChunkFailure(new Error("Failed to load chunk /_next/static/chunks/42.js"))).toBe(true);
  expect(isChunkFailure(new Error("Loading CSS chunk 123 failed."))).toBe(true);
  expect(isChunkFailure(Object.assign(new Error(), { name: "ChunkLoadError" }))).toBe(true);
});
