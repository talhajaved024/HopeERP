import { describe, expect, it } from "vitest";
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
