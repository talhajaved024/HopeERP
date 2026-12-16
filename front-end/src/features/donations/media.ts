import {
  IMAGE_MIME_TYPES,
  VIDEO_MAX_BYTES,
  VIDEO_MIME_TYPES,
  type DonationMedia,
  type DonationMediaList,
  type ImagePresigned,
  type JobStatus,
  type MediaUpdate,
} from "@hope/shared";
import { bffDelete, bffGet, bffPatch, bffPost } from "@/lib/bff-client";
import { prepareImage, validateImageFile } from "@/features/projects/image-upload";
import { waitForJob } from "@/features/receipts/api";

/** Photos and videos staff share with a donation's donor (shown in the donor portal). */
const base = (donationId: string) => `/donations/${encodeURIComponent(donationId)}/media`;

export const donationMediaKey = (donationId: string) => ["donations", "media", donationId] as const;

export const fetchDonationMedia = (donationId: string, signal?: AbortSignal) => bffGet<DonationMediaList>(base(donationId), signal);
export const updateDonationMedia = (donationId: string, mediaId: string, body: MediaUpdate) =>
  bffPatch<DonationMedia>(`${base(donationId)}/${encodeURIComponent(mediaId)}`, body);
export const deleteDonationMedia = (donationId: string, mediaId: string) => bffDelete(`${base(donationId)}/${encodeURIComponent(mediaId)}`);

const VIDEO_TYPES: readonly string[] = VIDEO_MIME_TYPES;
const IMAGE_TYPES: readonly string[] = IMAGE_MIME_TYPES;
/** What the file picker offers. The server decides what is really accepted. */
export const MEDIA_ACCEPT = [...IMAGE_MIME_TYPES, ...VIDEO_MIME_TYPES].join(",");

export const isVideoFile = (file: File) => VIDEO_TYPES.includes(file.type);

/** A reason the file cannot be uploaded, in words for the person choosing it; null when it can. */
export function validateMediaFile(file: File): string | null {
  if (IMAGE_TYPES.includes(file.type)) return validateImageFile(file);
  if (!isVideoFile(file)) return `${file.name}: use a JPEG, PNG or WebP photo, or an MP4 or WebM video`;
  if (file.size > VIDEO_MAX_BYTES) return `${file.name}: videos can be at most 100 MB`;
  return null;
}

/** PUT with progress (fetch cannot report upload progress, and a 100 MB video takes a while). */
function putWithProgress(url: string, body: Blob, contentType: string, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    // Storage is another origin: no cookies.
    request.withCredentials = false;
    request.setRequestHeader("content-type", contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`the upload was refused (${request.status})`));
    request.onerror = () => reject(new Error("the upload was interrupted"));
    request.send(body);
  });
}

/**
 * presign → PUT straight to object storage (the file never passes through the portal or the
 * API) → confirm → wait for the job that checks and publishes it. Photos are re-encoded in the
 * browser first (drops location data, caps the size); videos are sent as they are.
 */
export async function uploadDonationMedia(
  donationId: string,
  file: File,
  caption: string,
  onProgress: (percent: number) => void,
): Promise<void> {
  const body: Blob = isVideoFile(file) ? file : await prepareImage(file);
  const presigned = await bffPost<ImagePresigned>(`${base(donationId)}/presign`, { mimeType: body.type, bytes: body.size });
  try {
    await putWithProgress(presigned.uploadUrl, body, body.type, onProgress);
  } catch (error) {
    throw new Error(`${file.name}: ${error instanceof Error ? error.message : "the upload failed"}`);
  }
  const { jobId } = await bffPost<{ jobId: string }>(`${base(donationId)}/confirm`, {
    key: presigned.key,
    ...(caption.trim() ? { caption: caption.trim() } : {}),
  });
  const job: JobStatus = await waitForJob(jobId);
  const result = job.result as { accepted?: boolean; reason?: string } | undefined;
  if (!result?.accepted) throw new Error(`${file.name}: ${result?.reason ?? "the file was rejected"}`);
}
