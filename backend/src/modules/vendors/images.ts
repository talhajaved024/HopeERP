import { randomUUID } from "node:crypto";
import {
  IMAGE_MAX_BYTES,
  type ImagePresigned,
  type VendorImage,
  type VendorImagePresign,
  type VendorImageSlot,
} from "@hope/shared";
import { logger } from "../../lib/logger";
import { validationFailed } from "../../lib/problem";
import { ensureStorageReady, getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import { VARIANTS, encodeVariants, sniff, variantKeys } from "../images/service";

/**
 * Vendor pictures and CNIC images. Like profile pictures: the browser uploads to quarantine, and
 * saving the vendor checks the bytes, re-encodes them (dropping EXIF/GPS and anything appended) and
 * publishes them under `vendors/<id>/`. Objects are private; links live five minutes.
 */
const URL_SECONDS = 5 * 60;

export async function presignImage(input: VendorImagePresign): Promise<ImagePresigned> {
  if (!isStorageConfigured()) throw storageUnavailable();
  await ensureStorageReady();
  const key = `quarantine/vendors/${input.slot}/${randomUUID()}`;
  return { uploadUrl: await getStorage().presignedPutUrl(key, input.mimeType, input.bytes, URL_SECONDS), key };
}

export async function signImage(key: string | null): Promise<VendorImage | null> {
  if (!key || !isStorageConfigured()) return null;
  const keys = variantKeys(key);
  const storage = getStorage();
  const [thumbUrl, url] = await Promise.all([
    storage.signedGetUrl(keys.thumb, URL_SECONDS),
    storage.signedGetUrl(keys.full, URL_SECONDS),
  ]);
  return { thumbUrl, url };
}

/** Checks an upload and stores its variants; returns the key for the row. `field` names the form field in a refusal. */
export async function publishImage(vendorId: string, slot: VendorImageSlot, uploadKey: string, field: string): Promise<string> {
  if (!isStorageConfigured()) throw storageUnavailable();
  const refuse = (message: string) => validationFailed([{ path: field, message }]);
  const storage = getStorage();
  let original: Buffer;
  try {
    original = await storage.get(uploadKey);
  } catch {
    throw refuse("The image was not uploaded. Choose it again.");
  }
  if (original.length > IMAGE_MAX_BYTES) throw refuse("The image is larger than 10 MB");
  if (sniff(original) === null) throw refuse("Use a JPEG, PNG or WebP image");
  const variants = await encodeVariants(original);
  if (!variants) throw refuse("The image could not be read");
  const base = `vendors/${vendorId}/${slot}/${randomUUID()}`;
  await Promise.all(variants.map((v) => storage.put(`${base}/${v.width}.webp`, v.data, "image/webp")));
  return `${base}/${VARIANTS.full}.webp`;
}

/** Removes objects nothing refers to any more. A failure leaves a private, unreferenced object behind. */
async function discard(keys: string[]): Promise<void> {
  if (!isStorageConfigured()) return;
  const storage = getStorage();
  // No keys in the log: they contain the vendor's id.
  await Promise.all(keys.map((key) => storage.remove(key).catch((err: unknown) => logger.warn({ err }, "could not remove a vendor image"))));
}
export const removeUploads = (keys: string[]) => discard(keys);
export const removeImages = (keys: string[]) => discard(keys.flatMap((key) => Object.values(variantKeys(key))));
