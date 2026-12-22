import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import sharp, { type OutputInfo } from "sharp";
import {
  IMAGE_MAX_BYTES,
  IMAGE_MAX_EDGE,
  type ImageConfirm,
  type ImagePresign,
  type ImagePresigned,
  type ImageStage,
  type ImageUpdate,
  type ProjectImage,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { projectImages } from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { enqueue } from "../../jobs/queue";
import { toIso } from "../../lib/dates";
import { logger } from "../../lib/logger";
import { notFound, validationFailed } from "../../lib/problem";
import { ensureStorageReady, getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import * as projectsRepo from "../projects/repository";

const UPLOAD_URL_SECONDS = 5 * 60;
const VIEW_URL_SECONDS = 5 * 60;
/** Stored WebP variants, by longest edge. The largest is the row's `storage_key`. */
export const VARIANTS = { thumb: 400, medium: 1200, full: IMAGE_MAX_EDGE } as const;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const QUARANTINE_KEY = new RegExp(`^quarantine/(${UUID})/(before|during|after)/(${UUID})$`);

type ImageRow = typeof projectImages.$inferSelect;

export interface ImageJob {
  key: string;
  projectId: string;
  stage: ImageStage;
  imageId: string;
  caption: string | null;
  actorId: string;
}

export type ImageJobResult = { accepted: true; imageId: string } | { accepted: false; reason: string };

const variantKey = (projectId: string, imageId: string, width: number) =>
  `projects/${projectId}/${imageId}/${width}.webp`;

/** All three variant keys, derived from the stored (largest) one. */
export function variantKeys(storageKey: string): Record<keyof typeof VARIANTS, string> {
  const base = storageKey.slice(0, storageKey.lastIndexOf("/"));
  return {
    thumb: `${base}/${VARIANTS.thumb}.webp`,
    medium: `${base}/${VARIANTS.medium}.webp`,
    full: `${base}/${VARIANTS.full}.webp`,
  };
}

async function toProjectImage(row: ImageRow): Promise<ProjectImage> {
  const storage = getStorage();
  const keys = variantKeys(row.storageKey);
  const [thumb, medium, full] = await Promise.all([
    storage.signedGetUrl(keys.thumb, VIEW_URL_SECONDS),
    storage.signedGetUrl(keys.medium, VIEW_URL_SECONDS),
    storage.signedGetUrl(keys.full, VIEW_URL_SECONDS),
  ]);
  return {
    id: row.id,
    projectId: row.projectId,
    stage: row.stage,
    caption: row.caption,
    sortOrder: row.sortOrder,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
    urls: { thumb, medium, full },
    createdAt: toIso(row.createdAt),
  };
}

async function assertProject(ex: Executor, projectId: string): Promise<void> {
  if (!(await projectsRepo.findById(ex, projectId))) throw notFound("Project");
}

export function listRows(ex: Executor, projectId: string): Promise<ImageRow[]> {
  return ex
    .select()
    .from(projectImages)
    .where(eq(projectImages.projectId, projectId))
    .orderBy(asc(projectImages.stage), asc(projectImages.sortOrder), asc(projectImages.createdAt));
}

/** Buckets are private: every listing hands out fresh five-minute signed URLs. */
export async function listImages(projectId: string): Promise<{ data: ProjectImage[] }> {
  await assertProject(db, projectId);
  const rows = await listRows(db, projectId);
  if (rows.length > 0 && !isStorageConfigured()) throw storageUnavailable();
  return { data: await Promise.all(rows.map(toProjectImage)) };
}

/**
 * Step 1 of an upload (docs/02-backend.md §9): the browser gets a five-minute URL that accepts
 * exactly one object of the declared type and size, under a quarantine prefix nothing reads from.
 */
export async function presignUpload(projectId: string, input: ImagePresign): Promise<ImagePresigned> {
  if (!isStorageConfigured()) throw storageUnavailable();
  await ensureStorageReady();
  await assertProject(db, projectId);
  const key = `quarantine/${projectId}/${input.stage}/${randomUUID()}`;
  const uploadUrl = await getStorage().presignedPutUrl(key, input.mimeType, input.bytes, UPLOAD_URL_SECONDS);
  return { uploadUrl, key };
}

/** Step 2: the browser reports the upload; the image job validates and publishes it. */
export async function confirmUpload(
  projectId: string,
  input: ImageConfirm,
  actor: Actor & { id: string },
): Promise<{ jobId: string }> {
  const match = QUARANTINE_KEY.exec(input.key);
  if (!match || match[1] !== projectId) {
    throw validationFailed([{ path: "key", message: "This upload does not belong to this project" }]);
  }
  await assertProject(db, projectId);
  const jobId = await enqueue<ImageJob>(
    "images",
    {
      key: input.key,
      projectId,
      stage: match[2] as ImageStage,
      imageId: match[3] as string,
      caption: input.caption ?? null,
      actorId: actor.id,
    },
    { ownerId: actor.id },
  );
  return { jobId };
}

/** What the bytes really are — the declared MIME type is never trusted. */
export function sniff(buffer: Buffer): "jpeg" | "png" | "webp" | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "png";
  }
  if (buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") {
    return "webp";
  }
  return null;
}

export interface EncodedVariant {
  width: number;
  data: Buffer;
  info: OutputInfo;
}

/**
 * Re-encodes an uploaded image as WebP, by default as the three variants (smallest first). Re-encoding drops
 * EXIF/GPS data and anything appended to the file. Null when the bytes are not a readable image.
 */
export async function encodeVariants(original: Buffer, widths: readonly number[] = Object.values(VARIANTS)): Promise<EncodedVariant[] | null> {
  const variants: EncodedVariant[] = [];
  try {
    // rotate() applies the EXIF orientation before the metadata is dropped.
    const image = sharp(original, { failOn: "error", limitInputPixels: 60_000_000 }).rotate();
    for (const width of widths) {
      const { data, info } = await image
        .clone()
        .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true });
      variants.push({ width, data, info });
    }
  } catch {
    return null;
  }
  return variants;
}

/**
 * Worker step: check the magic bytes, re-encode with sharp (which drops EXIF/GPS and anything
 * appended to the file), write WebP variants under `projects/<id>/`, record the image and
 * remove the quarantined original. A file that is not an acceptable image is rejected — a
 * normal, final outcome, not an error to retry.
 */
export async function processImage(job: ImageJob): Promise<ImageJobResult> {
  const storage = getStorage();
  let original: Buffer;
  try {
    original = await storage.get(job.key);
  } catch {
    // Also the case when a retry runs after the image was already published.
    const [existing] = await db.select({ id: projectImages.id }).from(projectImages).where(eq(projectImages.id, job.imageId));
    return existing ? { accepted: true, imageId: existing.id } : { accepted: false, reason: "The upload was not found" };
  }

  const reject = async (reason: string): Promise<ImageJobResult> => {
    await storage.remove(job.key).catch((err: unknown) => logger.warn({ err }, "could not remove rejected upload"));
    return { accepted: false, reason };
  };
  if (original.length > IMAGE_MAX_BYTES) return reject("The image is larger than 10 MB");
  if (sniff(original) === null) return reject("The file is not a JPEG, PNG or WebP image");

  const variants = await encodeVariants(original);
  if (!variants) return reject("The image could not be read");

  await Promise.all(
    variants.map((v) => storage.put(variantKey(job.projectId, job.imageId, v.width), v.data, "image/webp")),
  );
  const largest = variants[variants.length - 1];
  if (!largest) throw new Error("No image variants were produced");

  await withAuditTx({ id: job.actorId, ip: null }, async (tx) => {
    await tx
      .insert(projectImages)
      .values({
        id: job.imageId,
        projectId: job.projectId,
        stage: job.stage,
        storageKey: variantKey(job.projectId, job.imageId, VARIANTS.full),
        mimeType: "image/webp",
        bytes: largest.data.length,
        widthPx: largest.info.width,
        heightPx: largest.info.height,
        caption: job.caption,
        sortOrder: sql`(SELECT COALESCE(max(sort_order), -1) + 1 FROM app.project_images
                        WHERE project_id = ${job.projectId} AND stage = ${job.stage}::app.image_stage)`,
        uploadedBy: job.actorId,
      })
      .onConflictDoNothing();
  });
  await storage.remove(job.key).catch((err: unknown) => logger.warn({ err }, "could not remove quarantined upload"));
  return { accepted: true, imageId: job.imageId };
}

export function updateImage(
  projectId: string,
  imageId: string,
  patch: ImageUpdate,
  actor: Actor,
): Promise<ProjectImage> {
  return withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .update(projectImages)
      .set({
        ...(patch.caption !== undefined ? { caption: patch.caption } : {}),
        ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      })
      .where(and(eq(projectImages.id, imageId), eq(projectImages.projectId, projectId)))
      .returning();
    if (!row) throw notFound("Image");
    return toProjectImage(row);
  });
}

export async function deleteImage(projectId: string, imageId: string, actor: Actor): Promise<void> {
  const storageKey = await withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .delete(projectImages)
      .where(and(eq(projectImages.id, imageId), eq(projectImages.projectId, projectId)))
      .returning({ storageKey: projectImages.storageKey });
    if (!row) throw notFound("Image");
    await audit(tx, {
      action: "PROJECT_IMAGE_DELETED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "project_images",
      recordId: imageId,
      data: { projectId },
    });
    return row.storageKey;
  });
  // The row is gone; a leftover object is harmless (private, unreferenced) but worth a log line.
  const storage = getStorage();
  await Promise.all(
    Object.values(variantKeys(storageKey)).map((key) =>
      storage.remove(key).catch((err: unknown) => logger.warn({ err, key }, "could not remove image object")),
    ),
  );
}
