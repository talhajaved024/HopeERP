import { IMAGE_MAX_BYTES, IMAGE_MAX_EDGE, IMAGE_MIME_TYPES } from "@hope/shared";

const ACCEPTED: readonly string[] = IMAGE_MIME_TYPES;
/** What the file picker offers. The server decides what is really accepted. */
export const IMAGE_ACCEPT = IMAGE_MIME_TYPES.join(",");
/** Refuse absurd inputs before decoding them in the browser. */
const MAX_SOURCE_BYTES = 40 * 1024 * 1024;

/** Target size keeping the aspect ratio, never enlarging. */
export function fitWithin(width: number, height: number, maxEdge: number = IMAGE_MAX_EDGE): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function validateImageFile(file: File): string | null {
  if (!ACCEPTED.includes(file.type)) return `${file.name}: use a JPEG, PNG or WebP image`;
  if (file.size > MAX_SOURCE_BYTES) return `${file.name}: the file is too large`;
  return null;
}

/**
 * Re-encodes the photo through a canvas before it leaves the device: this drops EXIF (including
 * GPS position) and caps the longest edge at 2560 px (docs/01-frontend.md §6). The server
 * re-validates and re-encodes again; this step is for privacy and upload size, not trust.
 */
export async function prepareImage(file: File): Promise<Blob> {
  // `from-image` bakes the EXIF orientation into the pixels, since the tag itself is dropped.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot process images");
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error(`${file.name}: the image could not be processed`);
    if (blob.size > IMAGE_MAX_BYTES) throw new Error(`${file.name}: the image is larger than 10 MB`);
    return blob;
  } finally {
    bitmap.close();
  }
}
