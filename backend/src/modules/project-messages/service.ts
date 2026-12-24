import { and, asc, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import {
  MESSAGE_STATUSES,
  PROJECT_MESSAGE_TOTAL_BYTES,
  projectMessageBytes,
  type MessageStatus,
  type ProjectMessage,
  type ProjectMessageCreate,
  type ProjectMessageDetail,
  type ProjectWhatsapp,
  type ProjectWhatsappDonor,
} from "@hope/shared";
import { getEnv } from "../../config/env";
import { db, type Executor } from "../../db/client";
import {
  completionReports,
  donationAllocations,
  donations,
  donors,
  projectImages,
  projectMessageFiles,
  projectMessageRecipients,
  projectMessages,
  projectVideos,
} from "../../db/tables";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { enqueue } from "../../jobs/queue";
import { toIso } from "../../lib/dates";
import { keyReused } from "../../lib/once";
import { conflict, notFound, validationFailed } from "../../lib/problem";
import { getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import { assertNumberOffered, getWhatsappSender, whatsappNotConfigured } from "../../lib/whatsapp";
import { isOwned, type RecordScope } from "../access/scope";
import { staffName, visibleName } from "../donor-access/service";
import { displayPhone, openField, whatsappNumber } from "../donors/contacts";
import { variantKeys } from "../images/service";
import { getCatalog } from "../lookups/catalog";
import { fitsWhatsapp } from "../media-review/uploads";
import * as projectsRepo from "../projects/repository";

/**
 * A project's photos, videos and completion report to its donors on WhatsApp (migration 0068). Creating a
 * message only saves who gets what; `sender.ts` sends it in the background.
 * Who may be messaged (owner's rule, 23 Dec 2026): donors with a donation allocated to the project; for a
 * project manager only donors that a project manager added.
 */
const THUMB_URL_SECONDS = 60 * 60;
const LIST_MAX = 100;

const m = projectMessages;
const r = projectMessageRecipients;
const f = projectMessageFiles;

export interface Reader {
  scope: RecordScope;
  role: string;
}

interface ProjectDonor {
  id: string;
  donorCode: string;
  fullName: string;
  createdBy: string | null;
  number: string | null;
}

/** The donors of a project, longest known first. The sender asks again for one donor just before it sends. */
export async function donorsOfProject(ex: Executor, projectId: string, donorId?: string): Promise<ProjectDonor[]> {
  const rows = await ex
    .select({ id: donors.id, donorCode: donors.donorCode, fullName: donors.fullName, createdBy: donors.createdBy, phoneEnc: donors.phoneEnc })
    .from(donors)
    .where(
      and(
        isNull(donors.deletedAt),
        donorId ? eq(donors.id, donorId) : undefined,
        inArray(
          donors.id,
          ex
            .select({ id: donations.donorId })
            .from(donationAllocations)
            .innerJoin(donations, eq(donations.id, donationAllocations.donationId))
            .where(eq(donationAllocations.projectId, projectId)),
        ),
      ),
    )
    .orderBy(asc(donors.createdAt), asc(donors.id));
  return rows.map(({ phoneEnc, ...donor }) => ({ ...donor, number: whatsappNumber(openField(phoneEnc)) }));
}

async function mustFindProject(id: string) {
  const project = await projectsRepo.findById(db, id);
  if (!project) throw notFound("Project");
  return project;
}

/** The donors' copy, without other donors' names. Its hash is there once the PDF is made. */
export async function donorReport(ex: Executor, projectId: string): Promise<{ reportNo: string; key: string | null } | null> {
  const [row] = await ex
    .select({ reportNo: completionReports.reportNo, key: completionReports.donorStorageKey, sha: completionReports.donorSha256 })
    .from(completionReports)
    .where(eq(completionReports.projectId, projectId));
  return row ? { reportNo: row.reportNo, key: row.sha ? row.key : null } : null;
}

async function reachable(projectId: string, scope: RecordScope) {
  const all = await donorsOfProject(db, projectId);
  const mine = all.filter((d) => isOwned(scope, d.createdBy));
  const taken = new Set<string>();
  const list = mine.map((donor) => {
    let blocker: ProjectWhatsappDonor["blocker"] = null;
    if (!donor.number) blocker = "no-phone";
    else if (taken.has(donor.number)) blocker = "same-number";
    else taken.add(donor.number);
    return { ...donor, blocker };
  });
  return { list, others: all.length - mine.length };
}

export async function preview(projectId: string, { scope }: Reader): Promise<ProjectWhatsapp> {
  const project = await mustFindProject(projectId);
  const sender = getWhatsappSender();
  const reached = inArray(r.status, ["waiting", "sending", "sent", "partial", "unconfirmed"]);
  const [{ list, others }, numbers, report, history] = await Promise.all([
    reachable(projectId, scope),
    sender?.numbers() ?? null,
    donorReport(db, projectId),
    db
      .select({
        donorId: r.donorId,
        lastSentAt: sql<string | null>`max(${r.updatedAt}) FILTER (WHERE ${r.status} IN ('sent', 'partial'))`,
        report: sql<boolean>`bool_or(${m.kind} = 'report')`,
        media: sql<string[] | null>`array_agg(DISTINCT COALESCE(${f.imageId}, ${f.videoId})::text) FILTER (WHERE COALESCE(${f.imageId}, ${f.videoId}) IS NOT NULL)`,
      })
      .from(r)
      .innerJoin(m, eq(m.id, r.messageId))
      .leftJoin(f, eq(f.messageId, m.id))
      .where(and(eq(m.projectId, projectId), reached))
      .groupBy(r.donorId),
  ]);
  const before = new Map(history.map((h) => [h.donorId, h]));
  const org = getEnv().org.name;
  return {
    donors: list.map((d) => ({
      donorId: d.id,
      donorCode: d.donorCode,
      fullName: d.fullName,
      phone: d.number ? displayPhone(d.number, true) : null,
      blocker: d.blocker,
      receivedMediaIds: before.get(d.id)?.media ?? [],
      receivedReport: before.get(d.id)?.report ?? false,
      lastSentAt: before.get(d.id)?.lastSentAt ? toIso(before.get(d.id)?.lastSentAt as string) : null,
    })),
    otherDonors: others,
    numbers: numbers ?? null,
    configured: sender !== null,
    report: report ? { reportNo: report.reportNo, ready: report.key !== null } : null,
    suggested: {
      media: `Dear {name}, here is the latest from ${project.title} (${project.projectCode}), the project your donation to ${org} supports.`,
      report: `Dear {name}, ${project.title} (${project.projectCode}), the project your donation to ${org} supported, is complete. The completion report is attached.`,
    },
  };
}

const invalid = (path: string, message: string) => validationFailed([{ path, message }]);

/** The chosen files, in the chosen order. All must be approved, on this project, and small enough together. */
async function chosenFiles(projectId: string, ids: string[]): Promise<{ imageId: string | null; videoId: string | null }[]> {
  const [images, videos] = await Promise.all([
    db.select({ id: projectImages.id }).from(projectImages).where(and(eq(projectImages.projectId, projectId), inArray(projectImages.id, ids))),
    db.select({ id: projectVideos.id, bytes: projectVideos.bytes }).from(projectVideos).where(and(eq(projectVideos.projectId, projectId), inArray(projectVideos.id, ids))),
  ]);
  const isImage = new Set(images.map((i) => i.id));
  if (images.length + videos.length !== ids.length) throw invalid("mediaIds", "A photo or video is no longer on the project. Load the page again.");
  if (videos.some((v) => !fitsWhatsapp("video", v.bytes))) throw invalid("mediaIds", "A video is larger than WhatsApp allows (16 MB)");
  const sizes = [...images.map(() => ({ kind: "image" as const, bytes: 0 })), ...videos.map((v) => ({ kind: "video" as const, bytes: v.bytes }))];
  if (projectMessageBytes(sizes) > PROJECT_MESSAGE_TOTAL_BYTES) throw invalid("mediaIds", "These are too large for one message. Send the videos separately.");
  return ids.map((id) => ({ imageId: isImage.has(id) ? id : null, videoId: isImage.has(id) ? null : id }));
}

export async function createMessage(
  projectId: string,
  input: ProjectMessageCreate,
  idempotencyKey: string,
  actor: Actor & { id: string },
  /** The user it belongs to: the viewed one inside a view. */
  ownerId: string,
  reader: Reader,
): Promise<{ message: ProjectMessage; replayed: boolean }> {
  const project = await mustFindProject(projectId);
  const [earlier] = await db.select().from(m).where(eq(m.idempotencyKey, idempotencyKey));
  if (earlier) {
    if (earlier.projectId !== projectId || earlier.createdBy !== ownerId || earlier.kind !== input.kind) throw keyReused();
    return { message: await getMessage(earlier.id, reader), replayed: true };
  }
  const sender = getWhatsappSender();
  if (!sender) throw whatsappNotConfigured();
  await assertNumberOffered(sender, input.from);

  const { list } = await reachable(projectId, reader.scope);
  const allowed = new Set(list.filter((d) => d.blocker === null).map((d) => d.id));
  if (!input.donorIds.every((id) => allowed.has(id))) throw invalid("donorIds", "One of these donors can't be messaged. Load the page again.");
  const files = input.kind === "media" ? await chosenFiles(projectId, input.mediaIds) : [];
  const report = input.kind === "report" ? await donorReport(db, projectId) : null;
  if (input.kind === "report" && !report?.key) throw conflict(report ? "The report PDF is still being generated" : "Generate the completion report first");

  const id = await withAuditTx(actor, async (tx) => {
    const [row] = await tx
      .insert(m)
      .values({ projectId, idempotencyKey, kind: input.kind, message: input.text, whatsappFrom: input.from, reportNo: report?.reportNo ?? null, createdBy: ownerId })
      .onConflictDoNothing()
      .returning({ id: m.id });
    if (!row) return undefined;
    if (files.length > 0) await tx.insert(f).values(files.map((file, position) => ({ messageId: row.id, position, ...file })));
    await tx.insert(r).values(input.donorIds.map((donorId) => ({ messageId: row.id, donorId })));
    await audit(tx, {
      action: "PROJECT_MESSAGE_CREATED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "project_messages",
      recordId: row.id,
      data: { projectId, projectCode: project.projectCode, kind: input.kind, from: input.from, files: files.length, donors: input.donorIds.length, reportNo: report?.reportNo ?? null },
    });
    return row.id;
  });
  // The same window sent twice at the same moment: the other request saved it.
  if (!id) return createMessage(projectId, input, idempotencyKey, actor, ownerId, reader);
  await enqueue("whatsapp", {}, { ownerId: null, discardOnComplete: true });
  return { message: await getMessage(id, reader), replayed: false };
}

// ---------- Following and stopping ------------------------------------------

type MessageRow = typeof projectMessages.$inferSelect & { creator: { name: string | null; isSuper: boolean } | null };
const read = (where: SQL) =>
  db
    .select({ row: m, creator: staffName(sql`"app"."project_messages"."created_by"`) })
    .from(m)
    .where(where)
    .orderBy(desc(m.createdAt), desc(m.id))
    .limit(LIST_MAX)
    .then((rows): MessageRow[] => rows.map(({ row, creator }) => ({ ...row, creator })));

async function toMessages(rows: MessageRow[], { scope, role }: Reader): Promise<ProjectMessage[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((x) => x.id);
  const [files, counts, catalog] = await Promise.all([
    db
      .select({
        messageId: f.messageId,
        imageId: f.imageId,
        videoId: f.videoId,
        stage: sql<ProjectMessage["files"][number]["stage"]>`COALESCE(${projectImages.stage}, ${projectVideos.stage})`,
        imageKey: projectImages.storageKey,
        posterKey: projectVideos.posterKey,
      })
      .from(f)
      .leftJoin(projectImages, eq(projectImages.id, f.imageId))
      .leftJoin(projectVideos, eq(projectVideos.id, f.videoId))
      .where(inArray(f.messageId, ids))
      .orderBy(f.messageId, f.position),
    db.select({ messageId: r.messageId, status: r.status, n: sql<number>`count(*)::int` }).from(r).where(inArray(r.messageId, ids)).groupBy(r.messageId, r.status),
    getCatalog(),
  ]);
  if (files.some((x) => x.imageKey ?? x.posterKey) && !isStorageConfigured()) throw storageUnavailable();
  const superReader = catalog.roles.get(role)?.isSuper ?? false;
  return Promise.all(
    rows.map(async (row): Promise<ProjectMessage> => {
      const count = Object.fromEntries(MESSAGE_STATUSES.map((s) => [s, counts.find((c) => c.messageId === row.id && c.status === s)?.n ?? 0])) as Record<MessageStatus, number>;
      return {
        id: row.id,
        projectId: row.projectId,
        kind: row.kind === "report" ? "report" : "media",
        text: row.message,
        from: row.whatsappFrom,
        reportNo: row.reportNo,
        files: await Promise.all(
          files
            .filter((x) => x.messageId === row.id)
            .map(async (x) => {
              const thumb = x.imageKey ? variantKeys(x.imageKey).thumb : x.posterKey;
              return {
                mediaId: x.imageId ?? x.videoId,
                kind: x.imageId ? ("image" as const) : x.videoId ? ("video" as const) : null,
                stage: x.stage,
                thumbUrl: thumb ? await getStorage().signedGetUrl(thumb, THUMB_URL_SECONDS) : null,
              };
            }),
        ),
        counts: count,
        active: count.waiting + count.sending > 0,
        canCancel: count.waiting > 0 && isOwned(scope, row.createdBy),
        createdByName: visibleName(row.creator, superReader),
        createdAt: toIso(row.createdAt),
      };
    }),
  );
}

export async function listMessages(projectId: string, reader: Reader): Promise<{ data: ProjectMessage[] }> {
  await mustFindProject(projectId);
  return { data: await toMessages(await read(eq(m.projectId, projectId)), reader) };
}

export async function getMessage(id: string, reader: Reader): Promise<ProjectMessageDetail> {
  const [message] = await toMessages(await read(eq(m.id, id)), reader);
  if (!message) throw notFound("Message");
  const rows = await db
    .select({ row: r, donorCode: donors.donorCode, fullName: donors.fullName })
    .from(r)
    .innerJoin(donors, eq(donors.id, r.donorId))
    .where(eq(r.messageId, id))
    .orderBy(asc(donors.fullName), asc(donors.id));
  return {
    ...message,
    recipients: rows.map(({ row, donorCode, fullName }) => ({
      donorId: row.donorId,
      donorCode,
      fullName,
      status: row.status as MessageStatus,
      detail: row.detail,
      nextAttemptAt: row.status === "waiting" ? toIso(row.nextAttemptAt) : null,
      updatedAt: toIso(row.updatedAt),
    })),
  };
}

/** Stops what has not gone out yet. One that got no answer from the service may have arrived. */
const stopWaiting = (tx: Executor, messages: SQL) =>
  tx
    .update(r)
    .set({
      status: sql`CASE WHEN ${r.attempts} = 0 THEN 'cancelled' ELSE 'unconfirmed' END`,
      detail: sql`CASE WHEN ${r.attempts} = 0 THEN NULL ELSE 'Stopped, but it may have arrived. Ask the donor.' END`,
      updatedAt: sql`now()`,
    })
    .where(and(messages, eq(r.status, "waiting")))
    .returning({ messageId: r.messageId });

/**
 * When an account is deactivated, nothing it queued goes out any more: whoever used it may not have been its owner.
 * Runs inside the transaction that deactivates the account.
 */
export async function stopMessagesOf(tx: Executor, userId: string, actor: Actor & { id: string }): Promise<void> {
  const stopped = await stopWaiting(tx, inArray(r.messageId, tx.select({ id: m.id }).from(m).where(eq(m.createdBy, userId))));
  const counts = new Map<string, number>();
  for (const { messageId } of stopped) counts.set(messageId, (counts.get(messageId) ?? 0) + 1);
  for (const [recordId, donorsNotMessaged] of counts) {
    await audit(tx, {
      action: "PROJECT_MESSAGE_CANCELLED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "project_messages",
      recordId,
      data: { donorsNotMessaged, accountDeactivated: userId },
    });
  }
}

export async function cancelMessage(id: string, actor: Actor & { id: string }, reader: Reader): Promise<ProjectMessageDetail> {
  const [row] = await db.select().from(m).where(eq(m.id, id));
  // Whoever may not stop it can still read it, so this says so rather than "not found".
  if (!row) throw notFound("Message");
  if (!isOwned(reader.scope, row.createdBy)) throw conflict("Only the person who sent this, or a manager, can stop it");
  await withAuditTx(actor, async (tx) => {
    const stopped = await stopWaiting(tx, eq(r.messageId, id));
    if (stopped.length === 0) return;
    await audit(tx, {
      action: "PROJECT_MESSAGE_CANCELLED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "project_messages",
      recordId: id,
      data: { projectId: row.projectId, donorsNotMessaged: stopped.length },
    });
  });
  return getMessage(id, reader);
}

/** The files as they are now; null when one was deleted from the project since. */
export async function filesToSend(ex: Executor, messageId: string) {
  const rows = await ex
    .select({
      imageKey: projectImages.storageKey,
      videoKey: projectVideos.storageKey,
      stage: sql<string>`COALESCE(${projectImages.stage}, ${projectVideos.stage})::text`,
      caption: sql<string | null>`COALESCE(${projectImages.caption}, ${projectVideos.caption})`,
    })
    .from(f)
    .leftJoin(projectImages, and(eq(projectImages.id, f.imageId), isNotNull(f.imageId)))
    .leftJoin(projectVideos, and(eq(projectVideos.id, f.videoId), isNotNull(f.videoId)))
    .where(eq(f.messageId, messageId))
    .orderBy(f.position);
  return rows.some((x) => !x.imageKey && !x.videoKey) ? null : rows;
}
