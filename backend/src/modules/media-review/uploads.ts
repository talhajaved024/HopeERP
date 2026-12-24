import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { and, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import sharp from "sharp";
import {
  IMAGE_MAX_BYTES,
  PROJECT_VIDEO_MAX_BYTES,
  REVIEW_RETENTION_DAYS,
  WHATSAPP_VIDEO_MAX_BYTES,
  type ImagePresigned,
  type ImageStage,
  type Paginated,
  type ProjectUpload,
  type ProjectUploadCreate,
  type ProjectUploadPresign,
  type ReviewListQuery,
  type ReviewStatus,
  type UploadInReview,
  type UploadsApprove,
  type UploadsReject,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { projectImages, projects, projectUploads, projectVideos, vendors } from "../../db/tables";
import { audit, SYSTEM_ACTOR, withAuditTx, type Actor } from "../../db/tx";
import { enqueue, JOB_ATTEMPTS, type JobContext } from "../../jobs/queue";
import { toIso } from "../../lib/dates";
import { logger } from "../../lib/logger";
import { decodeCursor, toPage } from "../../lib/pagination";
import { conflict, notFound, validationFailed } from "../../lib/problem";
import { ensureStorageReady, getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import { getVideoConverter, POSTER_FILE, sniffContainer, UnusableVideoError, VIDEO_FILE } from "../../lib/video";
import { staffName, visibleName } from "../donor-access/service";
import { encodeVariants, sniff, variantKey, variantKeys, VARIANTS } from "../images/service";
import { getCatalog } from "../lookups/catalog";
import { notify } from "../notifications/events";
import * as projectsRepo from "../projects/repository";

/**
 * Photos and videos of a project's work, from the upload to the decision (migration 0067). The file is
 * checked and re-encoded by the worker first, so a reviewer only ever opens a file we made ourselves.
 * Approving copies the row into `project_images` or `project_videos`; the files stay where they are.
 */
const IMAGE_URL_SECONDS = 5 * 60;
/** A large video on a slow connection. */
const VIDEO_URL_SECONDS = 60 * 60;
const VIEW_URL_SECONDS = 60 * 60;
const OWN_LIST_MAX = 200;
const POSTER_EDGE = 800;
const CURSOR_SCOPE = "project-uploads";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const QUARANTINE_KEY = new RegExp(`^quarantine/project-uploads/(${UUID})/([sv]-${UUID})/(before|during|after)/(image|video)/${UUID}$`);

const u = projectUploads;
type UploadRow = typeof projectUploads.$inferSelect;

/** Who uploads. `reviews`: they may approve, so what they upload is approved as soon as it is ready. */
export type Uploader = { staffId: string; reviews: boolean } | { vendorId: string };
const slotOf = (by: Uploader) => ("staffId" in by ? `s-${by.staffId}` : `v-${by.vendorId}`);
const ownedByUploader = (by: Uploader) => ("staffId" in by ? eq(u.uploadedBy, by.staffId) : eq(u.vendorId, by.vendorId));

export interface UploadJob {
  /** Marks the job on the shared "images" queue. */
  target: "project";
  uploadId: string;
  key: string;
}
export type UploadJobResult = { accepted: true; imageId: string } | { accepted: false; reason: string };

export const fitsWhatsapp = (kind: string, bytes: number | null) => kind === "image" || (bytes ?? Infinity) <= WHATSAPP_VIDEO_MAX_BYTES;

/** Every stored file of an upload, photo or video. */
export const filesOf = (row: { kind: string; storageKey: string | null; posterKey?: string | null }): string[] =>
  !row.storageKey ? [] : row.kind === "image" ? Object.values(variantKeys(row.storageKey)) : [row.storageKey, ...(row.posterKey ? [row.posterKey] : [])];

export async function removeFiles(keys: string[]): Promise<void> {
  const storage = getStorage();
  await Promise.all(keys.map((key) => storage.remove(key).catch((err: unknown) => logger.warn({ err, key }, "could not remove a project file"))));
}

/** All of them, or none and the error. */
async function storeFiles(files: { key: string; data: Buffer; type: string }[]): Promise<void> {
  const results = await Promise.allSettled(files.map((file) => getStorage().put(file.key, file.data, file.type)));
  const failed = results.find((r) => r.status === "rejected");
  if (!failed) return;
  await removeFiles(files.map((file) => file.key));
  throw failed.reason;
}

export async function toUploadInReview(row: UploadRow): Promise<UploadInReview> {
  const sign = (key: string) => getStorage().signedGetUrl(key, VIEW_URL_SECONDS);
  const image = row.kind === "image" && row.storageKey ? variantKeys(row.storageKey) : undefined;
  const [thumbUrl, url] = row.storageKey
    ? await Promise.all([image ? sign(image.thumb) : row.posterKey ? sign(row.posterKey) : null, sign(image ? image.full : row.storageKey)])
    : [null, null];
  return {
    id: row.id,
    projectId: row.projectId,
    kind: row.kind === "video" ? "video" : "image",
    stage: row.stage,
    status: row.status as ReviewStatus,
    caption: row.caption,
    thumbUrl,
    url,
    mimeType: row.mimeType,
    bytes: row.bytes,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
    durationSeconds: row.durationSeconds,
    failure: row.failure,
    decisionNote: row.decisionNote,
    decidedAt: row.decidedAt ? toIso(row.decidedAt) : null,
    createdAt: toIso(row.createdAt),
  };
}

// ---------- Uploading ------------------------------------------------------

export async function presignUpload(projectId: string, input: ProjectUploadPresign, by: Uploader): Promise<ImagePresigned> {
  if (!isStorageConfigured()) throw storageUnavailable();
  await ensureStorageReady();
  if (!(await projectsRepo.findById(db, projectId))) throw notFound("Project");
  const kind = input.mimeType.startsWith("video/") ? "video" : "image";
  const key = `quarantine/project-uploads/${projectId}/${slotOf(by)}/${input.stage}/${kind}/${randomUUID()}`;
  const uploadUrl = await getStorage().presignedPutUrl(key, input.mimeType, input.bytes, kind === "video" ? VIDEO_URL_SECONDS : IMAGE_URL_SECONDS);
  return { uploadUrl, key };
}

/**
 * The browser reports a finished upload. Sending it twice makes one upload. Its id is made here, never taken from the
 * key: the upload link keeps working for a while, so a file that is taken back and sent again may be another one, and
 * a reviewer's decision must not reach it.
 */
export async function createUpload(
  projectId: string,
  input: ProjectUploadCreate,
  by: Uploader,
  actor: Actor,
): Promise<{ upload: UploadInReview; jobId: string }> {
  const match = QUARANTINE_KEY.exec(input.key);
  if (!match || match[1] !== projectId || match[2] !== slotOf(by)) {
    throw validationFailed([{ path: "key", message: "This upload does not belong to this project" }]);
  }
  if (!(await projectsRepo.findById(db, projectId))) throw notFound("Project");
  const kind = match[4] as "image" | "video";
  await withAuditTx(actor, (tx) =>
    tx
      .insert(u)
      .values({
        id: randomUUID(),
        sourceKey: input.key,
        projectId,
        ...("staffId" in by ? { uploadedBy: by.staffId, autoApprove: by.reviews } : { vendorId: by.vendorId }),
        stage: match[3] as ImageStage,
        kind,
        caption: input.caption ?? null,
      })
      .onConflictDoNothing({ target: u.sourceKey }),
  );
  // The key names the project and the uploader (checked above), so this is never someone else's.
  const [row] = await db.select().from(u).where(eq(u.sourceKey, input.key));
  if (!row) throw notFound("Upload");
  // Queued again on a repeat: the first request may have saved the row and lost the queue. A second run finds nothing to do.
  const jobId = await enqueue<UploadJob>(kind === "video" ? "videos" : "images", { target: "project", uploadId: row.id, key: input.key }, { ownerId: actor.id });
  return { upload: await toUploadInReview(row), jobId };
}

/** The uploader's own photos and videos that aren't on the project (yet): waiting, refused or unusable. */
export async function listOwn(projectId: string, by: Uploader, options: { approvedToo?: boolean } = {}): Promise<UploadInReview[]> {
  const rows = await db
    .select()
    .from(u)
    .where(and(eq(u.projectId, projectId), ownedByUploader(by), options.approvedToo ? undefined : ne(u.status, "approved")))
    .orderBy(desc(u.createdAt), desc(u.id))
    .limit(OWN_LIST_MAX);
  if (rows.some((r) => r.storageKey) && !isStorageConfigured()) throw storageUnavailable();
  return Promise.all(rows.map(toUploadInReview));
}

/** Takes back an upload nobody has decided on yet. */
export async function withdraw(id: string, by: Uploader, actor: Actor): Promise<void> {
  const row = await withAuditTx(actor, async (tx) => {
    const [found] = await tx.select().from(u).where(and(eq(u.id, id), ownedByUploader(by))).for("update");
    if (!found) throw notFound("Photo or video");
    if (found.status === "approved" || found.status === "rejected") throw conflict("This has already been reviewed");
    await tx.delete(u).where(eq(u.id, id));
    await audit(tx, {
      action: "PROJECT_UPLOAD_WITHDRAWN",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "project_uploads",
      recordId: id,
      data: { projectId: found.projectId, vendorId: found.vendorId, status: found.status },
    });
    return found;
  });
  await removeFiles(filesOf(row));
}

// ---------- The worker's part ------------------------------------------------

/** A reason to show the uploader; the file will never become usable. */
class UnusableFile extends Error {}
/** Every run stores under a folder of its own: a second run of the same upload never touches the files of the first. */
type Prepared = Pick<UploadRow, "storageKey" | "posterKey" | "mimeType" | "bytes" | "widthPx" | "heightPx" | "durationSeconds">;

async function prepareImage(row: UploadRow, key: string): Promise<Prepared> {
  const storage = getStorage();
  const original = await storage.get(key).catch(() => {
    throw new UnusableFile("The upload was not found. Send it again.");
  });
  if (original.length > IMAGE_MAX_BYTES) throw new UnusableFile("The image is larger than 10 MB");
  if (sniff(original) === null) throw new UnusableFile("The file is not a JPEG, PNG or WebP image");
  const variants = await encodeVariants(original);
  const largest = variants?.at(-1);
  if (!variants || !largest) throw new UnusableFile("The image could not be read");
  const folder = randomUUID();
  await storeFiles(variants.map((v) => ({ key: variantKey(row.projectId, folder, v.width), data: v.data, type: "image/webp" })));
  return {
    storageKey: variantKey(row.projectId, folder, VARIANTS.full),
    posterKey: null,
    mimeType: "image/webp",
    bytes: largest.data.length,
    widthPx: largest.info.width,
    heightPx: largest.info.height,
    durationSeconds: null,
  };
}

/** Copies the object to disk, reading no more than the limit: the upload link outlives any check of its size. */
async function download(key: string, file: string): Promise<void> {
  const storage = getStorage();
  let source: AsyncIterable<Uint8Array> | Uint8Array[];
  try {
    source = storage.stream ? await storage.stream(key) : [await storage.get(key)];
  } catch {
    throw new UnusableFile("The upload was not found. Send it again.");
  }
  await pipeline(async function* () {
    let bytes = 0;
    for await (const chunk of source) {
      bytes += chunk.length;
      if (bytes > PROJECT_VIDEO_MAX_BYTES) throw new UnusableFile("The video is larger than 300 MB");
      yield chunk;
    }
  }, createWriteStream(file));
}

async function prepareVideo(row: UploadRow, key: string): Promise<Prepared> {
  const dir = await mkdtemp(path.join(tmpdir(), "hope-video-"));
  try {
    const input = path.join(dir, "input");
    await download(key, input);
    const file = await open(input);
    const head = Buffer.alloc(16);
    await file.read(head, 0, 16, 0).finally(() => file.close());
    const container = sniffContainer(head);
    if (!container) throw new UnusableFile("The file is not an MP4, MOV or WebM video");

    const made = await getVideoConverter().convert(input, container, dir);
    const video = path.join(dir, VIDEO_FILE);
    const base = `projects/${row.projectId}/${randomUUID()}`;
    const poster = await sharp(path.join(dir, POSTER_FILE)).resize({ width: POSTER_EDGE, height: POSTER_EDGE, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    await storeFiles([
      { key: `${base}/video.mp4`, data: await readFile(video), type: "video/mp4" },
      { key: `${base}/poster.webp`, data: poster, type: "image/webp" },
    ]);
    return { storageKey: `${base}/video.mp4`, posterKey: `${base}/poster.webp`, mimeType: "video/mp4", bytes: (await stat(video)).size, ...made };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const refuse = (id: string, failure: string) =>
  withAuditTx(SYSTEM_ACTOR, (tx) => tx.update(u).set({ status: "failed", failure }).where(and(eq(u.id, id), eq(u.status, "processing"))));

/** Checks and re-encodes one upload, then hands it to the reviewers (or publishes a reviewer's own). */
export async function processUpload(job: UploadJob, ctx?: Pick<JobContext, "attempt">): Promise<UploadJobResult> {
  const removeOriginal = () => removeFiles([job.key]);
  const [row] = await db.select().from(u).where(eq(u.id, job.uploadId));
  if (!row) {
    await removeOriginal();
    return { accepted: false, reason: "The upload was withdrawn" };
  }
  if (row.status !== "processing") {
    await removeOriginal();
    return row.status === "failed" ? { accepted: false, reason: row.failure ?? "" } : { accepted: true, imageId: row.id };
  }
  let prepared: Prepared;
  try {
    prepared = row.kind === "video" ? await prepareVideo(row, job.key) : await prepareImage(row, job.key);
  } catch (err) {
    if (err instanceof UnusableFile || err instanceof UnusableVideoError) {
      await refuse(row.id, err.message);
      await removeOriginal();
      return { accepted: false, reason: err.message };
    }
    // Our side failed (storage, disk). Tried again by the queue; the last time, the uploader is told.
    if (ctx && ctx.attempt >= JOB_ATTEMPTS) await refuse(row.id, "It could not be prepared. Send it again.");
    throw err;
  }

  const kept = await withAuditTx({ id: row.autoApprove ? row.uploadedBy : null, ip: null }, async (tx) => {
    const [ready] = await tx
      .update(u)
      .set({ ...prepared, status: "pending" })
      .where(and(eq(u.id, row.id), eq(u.status, "processing")))
      .returning();
    if (!ready) return false;
    if (ready.autoApprove && ready.uploadedBy) await publish(tx, ready, {}, { id: ready.uploadedBy, ip: null });
    else await announce(tx, ready);
    return true;
  });
  // Withdrawn meanwhile, or another run finished first: this run's files are nobody's.
  if (!kept) await removeFiles(filesOf({ ...row, ...prepared }));
  await removeOriginal();
  return kept ? { accepted: true, imageId: row.id } : { accepted: false, reason: "The upload was withdrawn" };
}

/** A photo job queued by the release before 0067. Valkey keeps it while a new version is installed. */
export interface OldImageJob {
  target?: undefined;
  key: string;
  projectId: string;
  stage: ImageStage;
  imageId: string;
  caption: string | null;
  actorId: string;
}

/** Such a photo waits for review like any other. Can go once no server runs a version from before 23 Dec 2026. */
export async function processOldImageJob(job: OldImageJob, ctx?: Pick<JobContext, "attempt">): Promise<UploadJobResult> {
  const [published] = await db.select({ id: projectImages.id }).from(projectImages).where(eq(projectImages.id, job.imageId));
  if (published) return { accepted: true, imageId: published.id };
  await withAuditTx({ id: job.actorId, ip: null }, (tx) =>
    tx
      .insert(u)
      .values({ id: job.imageId, projectId: job.projectId, uploadedBy: job.actorId, stage: job.stage, kind: "image", caption: job.caption })
      .onConflictDoNothing(),
  );
  return processUpload({ target: "project", uploadId: job.imageId, key: job.key }, ctx);
}

/** One notification for a series: a vendor sends twenty photos at a time. */
async function announce(tx: Executor, row: UploadRow): Promise<void> {
  const [earlier] = await tx
    .select({ id: u.id })
    .from(u)
    .where(and(eq(u.projectId, row.projectId), eq(u.status, "pending"), ne(u.id, row.id), sql`${u.createdAt} > now() - interval '1 hour'`))
    .limit(1);
  if (earlier) return;
  const project = await projectsRepo.findById(tx, row.projectId);
  await notify(tx, {
    kind: "media_submitted",
    actorId: row.uploadedBy,
    entity: { type: "media_review", id: row.projectId },
    summary: { subject: project?.title, code: project?.projectCode },
  });
}

// ---------- The decision -------------------------------------------------------

async function publish(tx: Executor, row: UploadRow, changes: { stage?: ImageStage; caption?: string | null }, actor: Actor & { id: string }): Promise<void> {
  const stage = changes.stage ?? row.stage;
  const caption = changes.caption === undefined ? row.caption : changes.caption || null;
  if (!row.storageKey || !row.bytes) throw new Error(`Upload ${row.id} has no file`);
  const common = { id: row.id, projectId: row.projectId, stage, caption, storageKey: row.storageKey, bytes: row.bytes, widthPx: row.widthPx, heightPx: row.heightPx, uploadedBy: row.uploadedBy };
  const last = (table: SQL) => sql<number>`(SELECT COALESCE(max(sort_order), -1) + 1 FROM ${table} WHERE project_id = ${row.projectId} AND stage = ${stage}::app.image_stage)`;
  if (row.kind === "video") {
    await tx.insert(projectVideos).values({ ...common, posterKey: row.posterKey ?? "", durationSeconds: row.durationSeconds ?? 0, sortOrder: last(sql`app.project_videos`) });
  } else {
    await tx.insert(projectImages).values({ ...common, mimeType: "image/webp", sortOrder: last(sql`app.project_images`) });
  }
  await tx.update(u).set({ status: "approved", stage, caption, decidedBy: actor.id, decidedAt: sql`now()` }).where(eq(u.id, row.id));
  await audit(tx, {
    action: "PROJECT_UPLOAD_APPROVED",
    actorId: actor.id,
    ip: actor.ip,
    tableName: "project_uploads",
    recordId: row.id,
    data: { projectId: row.projectId, vendorId: row.vendorId, kind: row.kind, stage },
  });
}

/** The uploads, locked, in a fixed order so two reviewers never wait for each other. All must still be waiting. */
async function lockPending(tx: Executor, ids: string[]): Promise<UploadRow[]> {
  const rows = await tx.select().from(u).where(inArray(u.id, ids)).orderBy(u.id).for("update");
  if (rows.length !== ids.length) throw notFound("Photo or video");
  const decided = rows.filter((r) => r.status !== "pending").length;
  if (decided > 0) throw conflict(decided === 1 ? "One of these is no longer waiting for review. Load the list again." : `${decided} of these are no longer waiting for review. Load the list again.`);
  return rows;
}

export async function approveUploads(input: UploadsApprove, actor: Actor & { id: string }, role: string): Promise<{ data: ProjectUpload[] }> {
  const ids = input.items.map((i) => i.id);
  await withAuditTx(actor, async (tx) => {
    const rows = new Map((await lockPending(tx, ids)).map((r) => [r.id, r]));
    // In the order the reviewer chose: it becomes the order on the project.
    for (const { id, ...changes } of input.items) await publish(tx, rows.get(id) as UploadRow, changes, actor);
  });
  return byIds(ids, role);
}

export async function rejectUploads({ ids, note }: UploadsReject, actor: Actor & { id: string }, role: string): Promise<{ data: ProjectUpload[] }> {
  await withAuditTx(actor, async (tx) => {
    for (const row of await lockPending(tx, ids)) {
      await tx.update(u).set({ status: "rejected", decidedBy: actor.id, decidedAt: sql`now()`, decisionNote: note }).where(eq(u.id, row.id));
      await audit(tx, {
        action: "PROJECT_UPLOAD_REJECTED",
        actorId: actor.id,
        ip: actor.ip,
        tableName: "project_uploads",
        recordId: row.id,
        data: { projectId: row.projectId, vendorId: row.vendorId, kind: row.kind, note },
      });
    }
  });
  return byIds(ids, role);
}

// ---------- The reviewers' list ---------------------------------------------------

const reviewQuery = () =>
  db
    .select({
      row: u,
      projectCode: projects.projectCode,
      projectTitle: projects.title,
      vendorCode: vendors.vendorCode,
      vendorName: vendors.name,
      uploader: staffName(sql`"app"."project_uploads"."uploaded_by"`),
      decider: staffName(sql`"app"."project_uploads"."decided_by"`),
    })
    .from(u)
    .innerJoin(projects, eq(projects.id, u.projectId))
    .leftJoin(vendors, eq(vendors.id, u.vendorId));
type ReviewRow = Awaited<ReturnType<typeof reviewQuery>>[number];

const isSuper = async (role: string) => (await getCatalog()).roles.get(role)?.isSuper ?? false;

async function toProjectUpload(r: ReviewRow, superReader: boolean): Promise<ProjectUpload> {
  return {
    ...(await toUploadInReview(r.row)),
    projectCode: r.projectCode,
    projectTitle: r.projectTitle,
    vendor: r.row.vendorId ? { id: r.row.vendorId, vendorCode: r.vendorCode ?? "", name: r.vendorName ?? "" } : null,
    uploadedByName: visibleName(r.uploader, superReader),
    decidedByName: visibleName(r.decider, superReader),
    fitsWhatsapp: fitsWhatsapp(r.row.kind, r.row.bytes),
  };
}

async function byIds(ids: string[], role: string): Promise<{ data: ProjectUpload[] }> {
  const superReader = await isSuper(role);
  const rows = await reviewQuery().where(inArray(u.id, ids));
  return { data: await Promise.all(ids.flatMap((id) => rows.filter((r) => r.row.id === id)).map((r) => toProjectUpload(r, superReader))) };
}

export async function listUploads(query: ReviewListQuery, role: string): Promise<Paginated<ProjectUpload>> {
  const cursor = decodeCursor(CURSOR_SCOPE, query.cursor);
  const rows = await reviewQuery()
    .where(
      and(
        query.status === "all" ? undefined : eq(u.status, query.status),
        query.projectId ? eq(u.projectId, query.projectId) : undefined,
        cursor ? sql`(${u.createdAt}, ${u.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(u.createdAt), desc(u.id))
    .limit(query.limit + 1);
  if (rows.some((r) => r.row.storageKey) && !isStorageConfigured()) throw storageUnavailable();
  const superReader = await isSuper(role);
  const page = toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.row.createdAt, r.row.id], (r) => r);
  return { ...page, data: await Promise.all(page.data.map((r) => toProjectUpload(r, superReader))) };
}

/** Maintenance: old refusals with their files, and uploads whose job was lost. */
export async function purgeUploads(): Promise<{ deleted: number }> {
  await withAuditTx(SYSTEM_ACTOR, (tx) =>
    tx.update(u).set({ status: "failed", failure: "It could not be prepared. Send it again." }).where(and(eq(u.status, "processing"), sql`${u.createdAt} < now() - interval '1 day'`)),
  );
  if (!isStorageConfigured()) return { deleted: 0 };
  const rows = await db
    .select()
    .from(u)
    .where(and(inArray(u.status, ["rejected", "failed"]), sql`COALESCE(${u.decidedAt}, ${u.createdAt}) < now() - make_interval(days => ${REVIEW_RETENTION_DAYS})`))
    .limit(200);
  if (rows.length === 0) return { deleted: 0 };
  await removeFiles(rows.flatMap(filesOf));
  await withAuditTx(SYSTEM_ACTOR, (tx) => tx.delete(u).where(inArray(u.id, rows.map((r) => r.id))));
  return { deleted: rows.length };
}
