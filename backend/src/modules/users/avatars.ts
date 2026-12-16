import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { AVATAR_MAX_BYTES, AVATAR_SIZE, type AvatarPresign, type AvatarPresigned } from "@hope/shared";
import { logger } from "../../lib/logger";
import { validationFailed } from "../../lib/problem";
import { ensureStorageReady, getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";

/**
 * Profile pictures (docs: users.avatar_key, migration 0010). The browser uploads the original
 * straight to storage under `quarantine/avatars/`; when the user is saved, the API checks the
 * bytes, re-encodes a 256 px square WebP (dropping EXIF/GPS and anything appended) under
 * `avatars/<userId>/`, and removes the original. Buckets are private: pictures are served only
 * through short-lived signed URLs.
 */
const UPLOAD_URL_SECONDS = 5 * 60;
const VIEW_URL_SECONDS = 60 * 60;

export async function presignAvatar(input: AvatarPresign): Promise<AvatarPresigned> {
  if (!isStorageConfigured()) throw storageUnavailable();
  await ensureStorageReady();
  const key = `quarantine/avatars/${randomUUID()}`;
  const uploadUrl = await getStorage().presignedPutUrl(key, input.mimeType, input.bytes, UPLOAD_URL_SECONDS);
  return { uploadUrl, key };
}

/** A signed URL for the stored picture; null when there is none or storage is unavailable. */
export async function avatarUrl(key: string | null): Promise<string | null> {
  if (!key || !isStorageConfigured()) return null;
  try {
    return await getStorage().signedGetUrl(key, VIEW_URL_SECONDS);
  } catch (err) {
    logger.warn({ err }, "could not sign an avatar URL");
    return null;
  }
}

/** What the bytes really are — the declared MIME type is never trusted. */
function isAcceptedImage(buffer: Buffer): boolean {
  const jpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP";
  return jpeg || png || webp;
}

const rejected = (message: string) => validationFailed([{ path: "avatarKey", message }]);

/**
 * Validates an uploaded original and stores the published picture. Returns its storage key.
 * Called before the user row is written, so a bad file changes nothing.
 */
export async function publishAvatar(userId: string, uploadKey: string): Promise<string> {
  if (!isStorageConfigured()) throw storageUnavailable();
  const storage = getStorage();
  let original: Buffer;
  try {
    original = await storage.get(uploadKey);
  } catch {
    throw rejected("The picture was not uploaded. Choose it again.");
  }
  const discard = () => storage.remove(uploadKey).catch((err: unknown) => logger.warn({ err }, "could not remove an avatar upload"));
  if (original.length >= AVATAR_MAX_BYTES) {
    await discard();
    throw rejected("The picture must be smaller than 5 MB.");
  }
  if (!isAcceptedImage(original)) {
    await discard();
    throw rejected("Use a JPEG, PNG or WebP picture.");
  }
  let data: Buffer;
  try {
    data = await sharp(original, { failOn: "error", limitInputPixels: 60_000_000 })
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover", position: "attention" })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    await discard();
    throw rejected("The picture could not be read.");
  }
  const key = `avatars/${userId}/${randomUUID()}.webp`;
  await storage.put(key, data, "image/webp");
  await discard();
  return key;
}

/** Removes a replaced picture. Failure only leaves an unreferenced object behind. */
export async function removeAvatar(key: string | null): Promise<void> {
  if (!key || !isStorageConfigured()) return;
  await getStorage().remove(key).catch((err: unknown) => logger.warn({ err }, "could not remove an old avatar"));
}
