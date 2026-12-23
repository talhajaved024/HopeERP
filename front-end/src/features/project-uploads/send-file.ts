import {
  projectUploadPresignSchema, projectUploadCreateSchema,
  type ProjectUploadPresign, type ProjectUploadCreate, type ImagePresigned, type ImageStage,
} from "@hope/shared";
import { prepareImage, validateImageFile } from "@/features/projects/image-upload";
import { putWithProgress } from "@/lib/put-with-progress";
import { isApiError } from "@/lib/problem";

export interface UploadTarget {
  presign: (body: ProjectUploadPresign, signal: AbortSignal) => Promise<ImagePresigned>;
  confirm: (body: ProjectUploadCreate, signal: AbortSignal) => Promise<unknown>;
}

export interface Selection {
  file: File;
  stage: ImageStage;
  caption: string;
}

export function fileProblem(file: File, stage: ImageStage) {
  if (!file.size) return "This file is empty.";
  if (file.type.startsWith("image/")) return validateImageFile(file);
  const parsed = projectUploadPresignSchema.safeParse({ stage, bytes: file.size, mimeType: file.type });
  return parsed.success ? null : parsed.error.issues[0]?.message ?? "Choose a different file.";
}

export async function sendFile(
  { file, caption, stage }: Selection, target: UploadTarget, signal: AbortSignal, progress: (value: number) => void,
) {
  const body = file.type.startsWith("image/") ? await prepareImage(file).catch(() => {
    throw new PhotoPreparationError();
  }) : file;
  signal.throwIfAborted();
  const request = projectUploadPresignSchema.parse({ stage, bytes: body.size, mimeType: body.type });
  const { uploadUrl, key } = await target.presign(request, signal);
  await putWithProgress(uploadUrl, body, body.type, progress, signal);
  signal.throwIfAborted();
  await target.confirm(projectUploadCreateSchema.parse({ key, caption }), signal);
}

class PhotoPreparationError extends Error {}

export function uploadProblem(error: unknown) {
  if (error instanceof PhotoPreparationError) return "Couldn’t prepare this photo. Try a smaller or different photo.";
  if (isApiError(error)) {
    if (error.status === 503) return "File storage is unavailable. Try again later.";
    if (error.status === 429 && error.retryAfter) return `Try again in ${error.retryAfter} seconds.`;
    if (error.slug === "project-closed") return "This project was cancelled.";
    if (error.status === 422) return error.problem.errors?.[0]?.message ?? "This file couldn’t be used.";
  }
  return "Couldn’t send this file. Check your connection and try again.";
}
