import { and, asc, eq } from "drizzle-orm";
import type { ImageUpdate, ProjectVideo } from "@hope/shared";
import { db } from "../../db/client";
import { projectUploads, projectVideos } from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { toIso } from "../../lib/dates";
import { notFound } from "../../lib/problem";
import { getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import * as projectsRepo from "../projects/repository";
import { fitsWhatsapp, removeFiles } from "./uploads";

/** A project's approved videos. Its photos are in the `images` module. */
const VIEW_URL_SECONDS = 60 * 60;
type VideoRow = typeof projectVideos.$inferSelect;

async function toVideo(row: VideoRow): Promise<ProjectVideo> {
  const storage = getStorage();
  const [posterUrl, url] = await Promise.all([storage.signedGetUrl(row.posterKey, VIEW_URL_SECONDS), storage.signedGetUrl(row.storageKey, VIEW_URL_SECONDS)]);
  return {
    id: row.id,
    projectId: row.projectId,
    stage: row.stage,
    caption: row.caption,
    sortOrder: row.sortOrder,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
    durationSeconds: row.durationSeconds,
    bytes: row.bytes,
    fitsWhatsapp: fitsWhatsapp("video", row.bytes),
    posterUrl,
    url,
    createdAt: toIso(row.createdAt),
  };
}

export async function listVideos(projectId: string): Promise<{ data: ProjectVideo[] }> {
  if (!(await projectsRepo.findById(db, projectId))) throw notFound("Project");
  const rows = await db
    .select()
    .from(projectVideos)
    .where(eq(projectVideos.projectId, projectId))
    .orderBy(asc(projectVideos.stage), asc(projectVideos.sortOrder), asc(projectVideos.createdAt));
  if (rows.length > 0 && !isStorageConfigured()) throw storageUnavailable();
  return { data: await Promise.all(rows.map(toVideo)) };
}

const one = (projectId: string, id: string) => and(eq(projectVideos.id, id), eq(projectVideos.projectId, projectId));

export function updateVideo(projectId: string, id: string, patch: ImageUpdate, actor: Actor): Promise<ProjectVideo> {
  return withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .update(projectVideos)
      .set({
        ...(patch.caption !== undefined ? { caption: patch.caption } : {}),
        ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      })
      .where(one(projectId, id))
      .returning();
    if (!row) throw notFound("Video");
    return toVideo(row);
  });
}

export async function deleteVideo(projectId: string, id: string, actor: Actor): Promise<void> {
  const row = await withAuditTx(actor, async (tx) => {
    const [gone] = await tx.delete(projectVideos).where(one(projectId, id)).returning();
    if (!gone) throw notFound("Video");
    await tx.delete(projectUploads).where(eq(projectUploads.id, id));
    await audit(tx, { action: "PROJECT_VIDEO_DELETED", actorId: actor.id, ip: actor.ip, tableName: "project_videos", recordId: id, data: { projectId } });
    return gone;
  });
  await removeFiles([row.storageKey, row.posterKey]);
}
