import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  IMAGE_MAX_BYTES,
  VIDEO_MAX_BYTES,
  isVideoMime,
  type DonationMedia,
  type DonationMediaList,
  type ImagePresigned,
  type MediaConfirm,
  type MediaPresign,
  type MediaUpdate,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { donationMedia } from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { enqueue } from "../../jobs/queue";
import { toIso } from "../../lib/dates";
import { logger } from "../../lib/logger";
import { notFound, validationFailed } from "../../lib/problem";
import { ensureStorageReady, getStorage, isStorageConfigured, SourceChangedError, storageUnavailable, type ObjectStat } from "../../lib/storage";
import * as donationsRepo from "../donations/repository";
import { accountExistsForDonor } from "../donor-portal/repository";
import { VARIANTS, encodeVariants, sniff, variantKeys } from "../images/service";

/**
 * Photos and videos staff attach to one donation, for that donation's donor to see in the donor
 * portal. Uploads follow the project-photo path: the browser PUTs to a signed quarantine URL, the
 * job checks what the bytes really are and publishes them under `donations/<id>/media/`.
 * Photos are re-encoded (metadata removed); videos are kept as uploaded.
 */
const UPLOAD_URL_SECONDS = 5 * 60;
/** A large video on a slow connection needs longer than a photo. */
const VIDEO_UPLOAD_URL_SECONDS = 30 * 60;
const VIEW_URL_SECONDS = 60 * 60;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const QUARANTINE_KEY = new RegExp(`^quarantine/donations/(${UUID})/(image|mp4|webm)/(${UUID})$`);
type Slot = "image" | "mp4" | "webm";

type MediaRow = typeof donationMedia.$inferSelect;

export interface DonationMediaJob {
  /** Marks the job on the shared "images" queue. */
  target: "donation";
  key: string;
  donationId: string;
  slot: Slot;
  mediaId: string;
  caption: string | null;
  actorId: string;
}

export type DonationMediaJobResult = { accepted: true; mediaId: string } | { accepted: false; reason: string };

const imageKey = (donationId: string, mediaId: string, width: number) => `donations/${donationId}/media/${mediaId}/${width}.webp`;
const videoKey = (donationId: string, mediaId: string, slot: "mp4" | "webm") => `donations/${donationId}/media/${mediaId}.${slot}`;

async function toMedia(row: MediaRow): Promise<DonationMedia> {
  const storage = getStorage();
  const keys = row.kind === "image" ? variantKeys(row.storageKey) : undefined;
  const [thumbUrl, url] = await Promise.all([
    keys ? storage.signedGetUrl(keys.thumb, VIEW_URL_SECONDS) : null,
    storage.signedGetUrl(keys ? keys.medium : row.storageKey, VIEW_URL_SECONDS),
  ]);
  return {
    id: row.id,
    donationId: row.donationId,
    kind: row.kind === "video" ? "video" : "image",
    mimeType: row.mimeType,
    bytes: row.bytes,
    caption: row.caption,
    sortOrder: row.sortOrder,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
    thumbUrl,
    url,
    createdAt: toIso(row.createdAt),
  };
}

async function mustFindDonation(ex: Executor, donationId: string) {
  const donation = await donationsRepo.findById(ex, donationId);
  if (!donation) throw notFound("Donation");
  return donation;
}

export async function listMedia(donationId: string): Promise<DonationMediaList> {
  const donation = await mustFindDonation(db, donationId);
  const rows = await db
    .select()
    .from(donationMedia)
    .where(eq(donationMedia.donationId, donationId))
    .orderBy(asc(donationMedia.sortOrder), asc(donationMedia.createdAt));
  if (rows.length > 0 && !isStorageConfigured()) throw storageUnavailable();
  return {
    data: await Promise.all(rows.map(toMedia)),
    donorHasAccount: await accountExistsForDonor(db, donation.donorId),
  };
}

/** Step 1: a signed URL that accepts exactly one object of the declared type and size. */
export async function presignUpload(donationId: string, input: MediaPresign): Promise<ImagePresigned> {
  if (!isStorageConfigured()) throw storageUnavailable();
  await ensureStorageReady();
  await mustFindDonation(db, donationId);
  const video = isVideoMime(input.mimeType);
  const slot: Slot = !video ? "image" : input.mimeType === "video/webm" ? "webm" : "mp4";
  const key = `quarantine/donations/${donationId}/${slot}/${randomUUID()}`;
  const uploadUrl = await getStorage().presignedPutUrl(key, input.mimeType, input.bytes, video ? VIDEO_UPLOAD_URL_SECONDS : UPLOAD_URL_SECONDS);
  return { uploadUrl, key };
}

/** Step 2: the browser reports the upload; the job validates and publishes it. */
export async function confirmUpload(donationId: string, input: MediaConfirm, actor: Actor & { id: string }): Promise<{ jobId: string }> {
  const match = QUARANTINE_KEY.exec(input.key);
  if (!match || match[1] !== donationId) {
    throw validationFailed([{ path: "key", message: "This upload does not belong to this donation" }]);
  }
  await mustFindDonation(db, donationId);
  const jobId = await enqueue<DonationMediaJob>(
    "images",
    {
      target: "donation",
      key: input.key,
      donationId,
      slot: match[2] as Slot,
      mediaId: match[3] as string,
      caption: input.caption ?? null,
      actorId: actor.id,
    },
    { ownerId: actor.id },
  );
  return { jobId };
}

/**
 * What a video container starts with. MP4 (ISO base media): a box named `ftyp` at byte 4, and
 * not the QuickTime brand, which browsers do not play. WebM/Matroska: the EBML magic number.
 */
export function sniffVideo(head: Buffer): "mp4" | "webm" | null {
  if (head.length >= 12 && head.toString("latin1", 4, 8) === "ftyp") {
    return head.toString("latin1", 8, 12) === "qt  " ? null : "mp4";
  }
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "webm";
  return null;
}

async function insertRow(job: DonationMediaJob, values: Pick<MediaRow, "kind" | "storageKey" | "mimeType" | "bytes" | "widthPx" | "heightPx">) {
  await withAuditTx({ id: job.actorId, ip: null }, async (tx) => {
    await tx
      .insert(donationMedia)
      .values({
        id: job.mediaId,
        donationId: job.donationId,
        ...values,
        caption: job.caption,
        sortOrder: sql`(SELECT COALESCE(max(sort_order), -1) + 1 FROM app.donation_media WHERE donation_id = ${job.donationId})`,
        uploadedBy: job.actorId,
      })
      .onConflictDoNothing();
  });
}

/**
 * Worker step. A file that is not an acceptable photo or video is rejected: a normal, final
 * outcome, not an error to retry.
 */
export async function processDonationMedia(job: DonationMediaJob): Promise<DonationMediaJobResult> {
  const storage = getStorage();
  const alreadyPublished = async (): Promise<DonationMediaJobResult> => {
    const [existing] = await db.select({ id: donationMedia.id }).from(donationMedia).where(eq(donationMedia.id, job.mediaId));
    return existing ? { accepted: true, mediaId: existing.id } : { accepted: false, reason: "The upload was not found" };
  };
  const reject = async (reason: string): Promise<DonationMediaJobResult> => {
    await storage.remove(job.key).catch((err: unknown) => logger.warn({ err }, "could not remove rejected upload"));
    return { accepted: false, reason };
  };
  const removeUpload = () => storage.remove(job.key).catch((err: unknown) => logger.warn({ err }, "could not remove quarantined upload"));

  // Published once: a second confirmation of the same upload (its URL may still accept a file)
  // never writes over what donors already see.
  const [existing] = await db.select({ id: donationMedia.id }).from(donationMedia).where(eq(donationMedia.id, job.mediaId));
  if (existing) {
    await removeUpload();
    return { accepted: true, mediaId: existing.id };
  }

  if (job.slot === "image") {
    let original: Buffer;
    try {
      original = await storage.get(job.key);
    } catch {
      // Also the case when a retry runs after the photo was already published.
      return alreadyPublished();
    }
    if (original.length > IMAGE_MAX_BYTES) return reject("The image is larger than 10 MB");
    if (sniff(original) === null) return reject("The file is not a JPEG, PNG or WebP image");
    const variants = await encodeVariants(original);
    const largest = variants?.[variants.length - 1];
    if (!variants || !largest) return reject("The image could not be read");

    await Promise.all(variants.map((v) => storage.put(imageKey(job.donationId, job.mediaId, v.width), v.data, "image/webp")));
    await insertRow(job, {
      kind: "image",
      storageKey: imageKey(job.donationId, job.mediaId, VARIANTS.full),
      mimeType: "image/webp",
      bytes: largest.data.length,
      widthPx: largest.info.width,
      heightPx: largest.info.height,
    });
    await removeUpload();
    return { accepted: true, mediaId: job.mediaId };
  }

  const mimeType = job.slot === "webm" ? "video/webm" : "video/mp4";
  const target = videoKey(job.donationId, job.mediaId, job.slot);
  /** Why these bytes are not an acceptable video, or null when they are. */
  const refusal = (bytes: number, head: Buffer): string | null =>
    bytes > VIDEO_MAX_BYTES ? "The video is larger than 100 MB" : sniffVideo(head) !== job.slot ? "The file is not an MP4 or WebM video" : null;
  const publish = async (bytes: number): Promise<DonationMediaJobResult> => {
    await insertRow(job, { kind: "video", storageKey: target, mimeType, bytes, widthPx: null, heightPx: null });
    await removeUpload();
    return { accepted: true, mediaId: job.mediaId };
  };

  // Storage that cannot copy on its own side: the video is read once, and the bytes that were
  // checked are the bytes that are written.
  if (!storage.stat || !storage.head || !storage.copy) {
    let whole: Buffer;
    try {
      whole = await storage.get(job.key);
    } catch {
      return alreadyPublished();
    }
    const refused = refusal(whole.length, whole.subarray(0, 16));
    if (refused) return reject(refused);
    await storage.put(target, whole, mimeType);
    return publish(whole.length);
  }

  // Otherwise the video never passes through this process: storage answers for its size and first
  // bytes, and copies it. The quarantine key stays writable for as long as its upload URL lives,
  // so what was checked there may not be what gets copied (security assessment SEC-008). Two
  // things close that gap:
  //  1. the copy is made only from the object that was checked (its ETag must still match);
  //  2. the published copy is checked again, at a key no upload URL can write to. Whatever
  //     happened in quarantine, a file that is not an acceptable video is never left published.
  let source: ObjectStat;
  let head: Buffer;
  try {
    source = await storage.stat(job.key);
    head = await storage.head(job.key, 16);
  } catch {
    return alreadyPublished();
  }
  const refused = refusal(source.bytes, head);
  if (refused) return reject(refused);

  const changed = "The upload changed while it was being checked. Upload the video again.";
  try {
    await storage.copy(job.key, target, mimeType, source.etag ?? undefined);
  } catch (err) {
    if (err instanceof SourceChangedError) return reject(changed);
    throw err;
  }
  const published = await storage.stat(target);
  const publishedRefusal = refusal(published.bytes, await storage.head(target, 16));
  if (publishedRefusal || published.bytes !== source.bytes) {
    await storage.remove(target).catch((err: unknown) => logger.warn({ err }, "could not remove a refused video"));
    return reject(publishedRefusal ?? changed);
  }
  return publish(published.bytes);
}

export function updateMedia(donationId: string, mediaId: string, patch: MediaUpdate, actor: Actor): Promise<DonationMedia> {
  return withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .update(donationMedia)
      .set({
        ...(patch.caption !== undefined ? { caption: patch.caption } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      })
      .where(and(eq(donationMedia.id, mediaId), eq(donationMedia.donationId, donationId)))
      .returning();
    if (!row) throw notFound("Photo or video");
    return toMedia(row);
  });
}

export async function deleteMedia(donationId: string, mediaId: string, actor: Actor): Promise<void> {
  const removed = await withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .delete(donationMedia)
      .where(and(eq(donationMedia.id, mediaId), eq(donationMedia.donationId, donationId)))
      .returning({ storageKey: donationMedia.storageKey, kind: donationMedia.kind });
    if (!row) throw notFound("Photo or video");
    await audit(tx, {
      action: "DONATION_MEDIA_DELETED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "donation_media",
      recordId: mediaId,
      data: { donationId, kind: row.kind },
    });
    return row;
  });
  // The row is gone; a leftover object is harmless (private, unreferenced) but worth a log line.
  const storage = getStorage();
  const keys = removed.kind === "image" ? Object.values(variantKeys(removed.storageKey)) : [removed.storageKey];
  await Promise.all(keys.map((key) => storage.remove(key).catch((err: unknown) => logger.warn({ err, key }, "could not remove media object"))));
}
