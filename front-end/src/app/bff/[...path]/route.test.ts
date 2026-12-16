import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

/**
 * Security assessment SEC-007: an export is relayed to the browser as the API produces it. The
 * portal never holds the whole file, and a browser that leaves stops the work upstream.
 */
const ORIGIN = "http://localhost:3200";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function exportRequest(signal?: AbortSignal): NextRequest {
  return new NextRequest(`${ORIGIN}/bff/exports/donations`, {
    method: "POST",
    headers: { origin: ORIGIN, host: "localhost:3200", "content-type": "application/json" },
    body: JSON.stringify({ format: "csv", filters: {} }),
    signal,
  });
}
const context = (...path: string[]) => ({ params: Promise.resolve({ path }) });

/** An API response whose body the test feeds chunk by chunk. */
function upstreamDownload() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
    cancel: cancelled,
  });
  const response = new Response(body, {
    status: 200,
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="hope-donations.csv"' },
  });
  return {
    response,
    cancelled,
    push: (text: string) => controller.enqueue(encoder.encode(text)),
    end: () => controller.close(),
  };
}

const within = <T>(promise: Promise<T>, what: string): Promise<T> =>
  Promise.race([promise, new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error(`${what} did not happen`)), 1000))]);

afterEach(() => vi.unstubAllGlobals());

describe("the BFF relays exports as a stream", () => {
  it("hands the first rows to the browser before the API has produced the last ones", async () => {
    const upstream = upstreamDownload();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(upstream.response));
    upstream.push("Donor,Amount\r\n");

    // The export is still running upstream: a response that waited for all of it would not arrive.
    const response = await within(POST(exportRequest(), context("exports", "donations")), "the response");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="hope-donations.csv"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");

    const reader = response.body!.getReader();
    expect(decoder.decode((await within(reader.read(), "the first chunk")).value)).toBe("Donor,Amount\r\n");

    upstream.push("Amina,100.00\r\n");
    upstream.end();
    expect(decoder.decode((await reader.read()).value)).toBe("Amina,100.00\r\n");
    expect((await reader.read()).done).toBe(true);
  });

  it("cancels the API's response when the browser stops reading", async () => {
    const upstream = upstreamDownload();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(upstream.response));
    upstream.push("Donor,Amount\r\n");
    const response = await POST(exportRequest(), context("exports", "donations"));
    await response.body!.cancel();
    expect(upstream.cancelled).toHaveBeenCalledTimes(1);
  });

  it("ties the API request to the browser's connection", async () => {
    const upstream = upstreamDownload();
    const fetchMock = vi.fn().mockResolvedValue(upstream.response);
    vi.stubGlobal("fetch", fetchMock);
    const browser = new AbortController();
    await POST(exportRequest(browser.signal), context("exports", "donations"));

    const sent = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/exports\/donations$/);
    expect(sent.signal?.aborted).toBe(false);
    browser.abort();
    expect(sent.signal?.aborted).toBe(true);
  });

  it("still relays a refused export as an ordinary problem document", async () => {
    const problem = JSON.stringify({ type: "https://errors/forbidden", title: "Forbidden", status: 403 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(problem, { status: 403, headers: { "content-type": "application/problem+json" } })));
    const response = await POST(exportRequest(), context("exports", "donations"));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ title: "Forbidden" });
  });

  it("leaves ordinary JSON calls as they were", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"data":[]}', { status: 200, headers: { "content-type": "application/json" } })));
    const request = new NextRequest(`${ORIGIN}/bff/donors`, { headers: { host: "localhost:3200" } });
    const response = await GET(request, context("donors"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [] });
  });
});
