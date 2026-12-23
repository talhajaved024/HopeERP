import { afterEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../config/env";
import { createS3Storage } from "./storage";

const config = {
  endpoint: "https://account.r2.example",
  bucket: "hope-erp-prod",
  accessKey: "example-access-key",
  secretKey: "example-secret-key",
  region: "auto",
};

describe("browser upload URLs", () => {
  it("sign only content-type and length, even with server-side encryption on", async () => {
    // With S3_SSE in the signature, the browser's PUT (which sends only content-type) was refused.
    for (const sse of [undefined, "AES256", "aws:kms"] as const) {
      const url = new URL(await createS3Storage({ ...config, sse }).presignedPutUrl("quarantine/avatars/x", "image/png", 1234, 300));
      expect(url.searchParams.get("X-Amz-SignedHeaders"), `S3_SSE=${sse}`).toBe("content-length;content-type;host");
      expect(url.searchParams.has("x-amz-server-side-encryption")).toBe(false);
    }
  });
});

describe("links to look at files", () => {
  afterEach(() => vi.useRealTimers());
  const at = async (time: string, seconds: number) => {
    vi.useFakeTimers({ now: new Date(time), toFake: ["Date"] });
    return createS3Storage({ ...config, sse: undefined }).signedGetUrl("projects/p/video.mp4", seconds);
  };

  it("stay the same for five minutes, so a page that reads its list again doesn't load every picture again", async () => {
    const first = await at("2026-12-23T10:00:01Z", 3600);
    expect(await at("2026-12-23T10:04:59Z", 3600)).toBe(first);
    expect(await at("2026-12-23T10:05:00Z", 3600)).not.toBe(first);
  });

  it("never work longer than asked, and always at least 55 minutes of the hour", async () => {
    const url = new URL(await at("2026-12-23T10:04:59Z", 3600));
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261223T100000Z");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
  });

  it("that are short-lived (receipts, identity cards) are signed at the moment they are asked for", async () => {
    const url = new URL(await at("2026-12-23T10:04:59Z", 300));
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261223T100459Z");
  });
});

describe("S3_SSE", () => {
  const withS3 = (sse: string | undefined) =>
    loadEnv({
      ...process.env,
      S3_ENDPOINT: "https://account.r2.example",
      S3_BUCKET: "hope-erp-prod",
      S3_ACCESS_KEY: "example-access-key",
      S3_SECRET_KEY: "example-secret-key",
      ...(sse === undefined ? {} : { S3_SSE: sse }),
    }).s3;

  it("empty or unset means no encryption header (R2/B2); a value is kept", () => {
    expect(withS3("")?.sse).toBeUndefined();
    expect(withS3(undefined)?.sse).toBeUndefined();
    expect(withS3("AES256")?.sse).toBe("AES256");
  });

  it("refuses an unknown value", () => {
    expect(() => withS3("rot13")).toThrow(/S3_SSE/);
  });
});
