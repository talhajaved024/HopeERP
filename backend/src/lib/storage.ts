import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getEnv, type S3Config } from "../config/env";
import { HttpProblem } from "./problem";

export interface SignedUrlOptions {
  /** Suggested file name for the browser's download. */
  downloadName?: string;
}

export interface ObjectStat {
  bytes: number;
  /** Identifies the object's content as storage holds it; null when storage does not say. */
  etag: string | null;
}

/** The object at the source key is no longer the one that was checked (it was replaced). */
export class SourceChangedError extends Error {
  constructor(key: string) {
    super(`Object ${key} changed before it was copied`);
    this.name = "SourceChangedError";
  }
}

const statusOf = (err: unknown): number | undefined => (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
const nameOf = (err: unknown): string => (err instanceof Error ? err.name : "");

/** Private object storage. Files are only ever served through short-lived signed URLs. */
export interface ObjectStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Removing a missing object is not an error. */
  remove(key: string): Promise<void>;
  /** URL the browser PUTs one file to, valid only for this key, content type and exact size. */
  presignedPutUrl(key: string, contentType: string, bytes: number, expiresSeconds: number): Promise<string>;
  signedGetUrl(key: string, expiresSeconds: number, options?: SignedUrlOptions): Promise<string>;
  /**
   * For files too large to load whole (videos). Optional: without them the callers fall back to
   * get() and put(), which is fine for the small objects of a test double.
   */
  stat?(key: string): Promise<ObjectStat>;
  /** The object as it arrives, for writing a large file to disk. */
  stream?(key: string): Promise<AsyncIterable<Uint8Array>>;
  /** The first `length` bytes of the object. */
  head?(key: string, length: number): Promise<Buffer>;
  /**
   * Server-side copy: the bytes never pass through the API. With `ifMatch` (an ETag from stat),
   * the copy is made only while the source is still that object; otherwise SourceChangedError.
   */
  copy?(fromKey: string, toKey: string, contentType: string, ifMatch?: string): Promise<void>;
  /**
   * Keys under `prefix` last modified before `olderThan`, at most `max` of them. Optional: storage
   * that cannot list (simple test doubles) is skipped by the quarantine sweep.
   */
  listKeysOlderThan?(prefix: string, olderThan: Date, max: number): Promise<string[]>;
}

/**
 * Links that work for an hour or more are the same for five minutes: a page that reads its list again
 * (every 5 seconds while a video is prepared) must not load every picture again or restart a video.
 * They are signed as of the start of those five minutes, so they stop up to five minutes early, never late.
 */
const STABLE_FROM_SECONDS = 60 * 60;
const STABLE_WINDOW_MS = 5 * 60_000;

/** Pages of 1,000 keys read per sweep at most, so one run stays bounded however full the prefix. */
const MAX_LIST_PAGES = 20;

export const storageUnavailable = () =>
  new HttpProblem({
    status: 503,
    slug: "storage-unavailable",
    title: "Document storage is not available",
    detail: "Object storage is not configured on this server",
  });

export class S3Storage implements ObjectStorage {
  private readonly client: S3Client;

  constructor(private readonly config: S3Config) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      // MinIO and most S3-compatible stores are addressed by path, not by bucket subdomain.
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ...(this.config.sse ? { ServerSideEncryption: this.config.sse } : {}),
      }),
    );
  }

  async get(key: string): Promise<Buffer> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }));
    if (!res.Body) throw new Error(`Object ${key} has no body`);
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async stream(key: string): Promise<AsyncIterable<Uint8Array>> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }));
    if (!res.Body) throw new Error(`Object ${key} has no body`);
    return res.Body as AsyncIterable<Uint8Array>;
  }

  async stat(key: string): Promise<ObjectStat> {
    const res = await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }));
    return { bytes: res.ContentLength ?? 0, etag: res.ETag ?? null };
  }

  async head(key: string, length: number): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key, Range: `bytes=0-${Math.max(0, length - 1)}` }),
    );
    if (!res.Body) throw new Error(`Object ${key} has no body`);
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async copy(fromKey: string, toKey: string, contentType: string, ifMatch?: string): Promise<void> {
    const send = (precondition: string | undefined) =>
      this.client.send(
        new CopyObjectCommand({
          Bucket: this.config.bucket,
          // Path-style source, each segment encoded (keys here are UUIDs and fixed words).
          CopySource: `${this.config.bucket}/${fromKey.split("/").map(encodeURIComponent).join("/")}`,
          Key: toKey,
          ContentType: contentType,
          MetadataDirective: "REPLACE",
          ...(precondition ? { CopySourceIfMatch: precondition } : {}),
          ...(this.config.sse ? { ServerSideEncryption: this.config.sse } : {}),
        }),
      );
    if (!ifMatch) {
      await send(undefined);
      return;
    }
    try {
      await send(ifMatch);
    } catch (err) {
      if (statusOf(err) === 412 || nameOf(err) === "PreconditionFailed") throw new SourceChangedError(fromKey);
      // An S3-compatible store without conditional copy says so (501 / NotImplemented): copy
      // without it. The caller checks the copy itself afterwards, which does not depend on this.
      if (statusOf(err) === 501 || nameOf(err) === "NotImplemented") {
        await send(undefined);
        return;
      }
      throw err;
    }
  }

  async listKeysOlderThan(prefix: string, olderThan: Date, max: number): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const res = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.config.bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }),
      );
      for (const object of res.Contents ?? []) {
        if (object.Key && object.LastModified && object.LastModified < olderThan) {
          keys.push(object.Key);
          if (keys.length >= max) return keys;
        }
      }
      if (!res.IsTruncated || !res.NextContinuationToken) break;
      token = res.NextContinuationToken;
    }
    return keys;
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }

  presignedPutUrl(key: string, contentType: string, bytes: number, expiresSeconds: number): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: bytes,
      // No ServerSideEncryption here, deliberately: it would become a signed header that the
      // browser's PUT does not send, and storage would refuse every avatar and photo upload.
      // Uploads land in quarantine/ and are covered by the bucket's default encryption at rest
      // (R2, B2 and S3 all encrypt by default); the files the app keeps are written by put(),
      // which applies S3_SSE when it is set.
    });
    // Signing these headers makes storage reject an upload of another type or size.
    return getSignedUrl(this.client, command, {
      expiresIn: expiresSeconds,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
  }

  signedGetUrl(key: string, expiresSeconds: number, options: SignedUrlOptions = {}): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.config.bucket,
      Key: key,
      ...(options.downloadName
        ? { ResponseContentDisposition: `attachment; filename="${options.downloadName.replace(/[^\w.-]/g, "_")}"` }
        : {}),
    });
    return getSignedUrl(this.client, command, {
      expiresIn: expiresSeconds,
      ...(expiresSeconds >= STABLE_FROM_SECONDS
        ? { signingDate: new Date(Math.floor(Date.now() / STABLE_WINDOW_MS) * STABLE_WINDOW_MS) }
        : {}),
    });
  }

  /** Development convenience (the store starts empty), and scripts/prepare-storage.ts for a self-hosted production store. */
  async ensureBucket(allowedOrigins: string[]): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.config.bucket }));
    }
    // The portal uploads project photos straight to storage, so its origin needs CORS for PUT.
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket: this.config.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: allowedOrigins,
              AllowedMethods: ["PUT", "GET"],
              AllowedHeaders: ["content-type"],
              MaxAgeSeconds: 600,
            },
          ],
        },
      }),
    );
  }
}

/** Used when S3_* is not configured: every call fails with a clear 503. */
const unconfigured: ObjectStorage = {
  put: () => Promise.reject(storageUnavailable()),
  get: () => Promise.reject(storageUnavailable()),
  remove: () => Promise.reject(storageUnavailable()),
  presignedPutUrl: () => Promise.reject(storageUnavailable()),
  signedGetUrl: () => Promise.reject(storageUnavailable()),
};

let current: ObjectStorage | undefined;

/** An S3 client for `config` (tests check the URLs it signs; the app uses getStorage()). */
export function createS3Storage(config: S3Config): ObjectStorage {
  return new S3Storage(config);
}

export function getStorage(): ObjectStorage {
  if (!current) {
    const config = getEnv().s3;
    current = config ? new S3Storage(config) : unconfigured;
  }
  return current;
}

export function isStorageConfigured(): boolean {
  return getStorage() !== unconfigured;
}

/** Swapped by tests for an in-memory store. */
export function setStorage(storage: ObjectStorage): void {
  current = storage;
}

let ready: Promise<void> | null = null;

/**
 * Before handing out an upload URL (which is signed locally, without contacting storage): make
 * sure storage answers, and outside production that the bucket and its CORS rule exist. This
 * also covers storage started after the API. Remembered once it succeeds; 503 while it fails.
 */
export function ensureStorageReady(): Promise<void> {
  ready ??= prepareStorage().then((state) => {
    if (state === "ready") return;
    ready = null;
    throw storageUnavailable();
  });
  return ready;
}

/** Creates the bucket outside production when it does not exist yet. Never throws. */
export async function prepareStorage(): Promise<"ready" | "unconfigured" | "unreachable"> {
  const storage = getStorage();
  if (!(storage instanceof S3Storage)) return storage === unconfigured ? "unconfigured" : "ready";
  if (getEnv().isProduction) return "ready";
  try {
    await storage.ensureBucket(getEnv().corsOrigins);
    return "ready";
  } catch {
    return "unreachable";
  }
}
