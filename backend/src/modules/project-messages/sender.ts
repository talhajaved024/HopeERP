import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { WHATSAPP_CAPTION_MAX } from "@hope/shared";
import { db } from "../../db/client";
import { projectMessageRecipients } from "../../db/tables";
import { logger } from "../../lib/logger";
import { HttpProblem } from "../../lib/problem";
import { getStorage } from "../../lib/storage";
import { getWhatsappSender, type WhatsappAttachment } from "../../lib/whatsapp";
import { variantKeys } from "../images/service";
import { getCatalog } from "../lookups/catalog";
import { donorReport, donorsOfProject, filesToSend } from "./service";

/**
 * Sends the waiting messages one after another. The database is the list of what is left, so a restart, a limit
 * or a disconnected number loses nothing: a run takes what is due, and one starts every minute.
 * Never twice to a donor: the recipient's id is the service's Idempotency-Key and never changes, and a message is
 * tried again only when the answer was "not sent, try later" or there was no answer at all.
 */
const RUN_MS = 50_000;
/** The service takes 20 requests a minute per number; receipts are sent from the same numbers. */
let gapMs = 4_000;
const SEND_TIMEOUT_MS = 5 * 60_000;
/** A "sending" one this old belonged to a worker that stopped. Longer than a send can take. */
const STALE = "15 minutes";
const GIVE_UP = "7 days";
const MAX_UNANSWERED = 5;
/** After this many limit answers in a row, the number rests until the next run. */
const LIMITS_IN_A_ROW = 3;
const PHOTO_EDGE = 1600;

/** Tests don't wait. */
export function setSendGap(ms: number): void {
  gapMs = ms;
}

interface Due extends Record<string, unknown> {
  id: string;
  messageId: string;
  donorId: string;
  attempts: number;
  projectId: string;
  kind: string;
  text: string;
  from: string;
}

/** Marks the next due message as being sent. Another worker skips it. */
async function claim(skipNumbers: string[]): Promise<Due | undefined> {
  const result = await db.execute<Due>(sql`
    UPDATE app.project_message_recipients r
    SET status = 'sending', attempts = r.attempts + (r.status = 'sending')::int, updated_at = now()
    FROM app.project_messages m
    WHERE m.id = r.message_id AND r.id = (
      SELECT q.id FROM app.project_message_recipients q JOIN app.project_messages qm ON qm.id = q.message_id
      WHERE ((q.status = 'waiting' AND q.next_attempt_at <= now()) OR (q.status = 'sending' AND q.updated_at < now() - ${STALE}::interval))
        AND NOT (qm.whatsapp_from = ANY(ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(skipNumbers)}::jsonb))))
      ORDER BY qm.created_at, qm.id, q.next_attempt_at, q.id
      LIMIT 1 FOR UPDATE OF q SKIP LOCKED)
    RETURNING r.id, r.message_id AS "messageId", r.donor_id AS "donorId", r.attempts, m.project_id AS "projectId", m.kind, m.message AS text, m.whatsapp_from AS "from"`);
  return result.rows[0];
}

type Outcome = { status: "sent" | "partial" | "unconfirmed" | "failed"; detail?: string; serviceId?: string } | { status: "waiting"; detail: string; seconds: number; unanswered?: true };

async function record(due: Due, outcome: Outcome): Promise<void> {
  const waiting = outcome.status === "waiting";
  await db
    .update(projectMessageRecipients)
    .set({
      status: outcome.status,
      detail: outcome.detail?.slice(0, 500) ?? null,
      updatedAt: sql`now()`,
      ...(waiting
        ? { nextAttemptAt: sql`now() + make_interval(secs => ${outcome.seconds})`, attempts: due.attempts + (outcome.unanswered ? 1 : 0) }
        : { serviceId: outcome.serviceId ?? null }),
    })
    .where(eq(projectMessageRecipients.id, due.id));
}

/** The files of the message being sent, kept for its next donor. */
interface FileCache {
  messageId?: string;
  files: Map<string, Buffer>;
}

async function load(cache: FileCache, messageId: string, key: string, make: () => Promise<Buffer>): Promise<Buffer> {
  if (cache.messageId !== messageId) {
    cache.messageId = messageId;
    cache.files.clear();
  }
  const kept = cache.files.get(key);
  if (kept) return kept;
  const made = await make();
  cache.files.set(key, made);
  return made;
}

/** The text and files for one donor, or why it can't be sent any more. */
async function compose(due: Due, donorName: string, cache: FileCache): Promise<{ text: string; attachments: WhatsappAttachment[] } | string> {
  const storage = getStorage();
  const text = due.text.replaceAll("{name}", () => donorName);
  if (due.kind === "report") {
    const report = await donorReport(db, due.projectId);
    if (!report?.key) return "The completion report is no longer available";
    const key = report.key;
    const data = await load(cache, due.messageId, key, () => storage.get(key));
    return { text: text.slice(0, WHATSAPP_CAPTION_MAX), attachments: [{ type: "document", mimetype: "application/pdf", filename: `${report.reportNo}.pdf`, data }] };
  }
  const files = await filesToSend(db, due.messageId);
  if (!files || files.length === 0) return "A photo or video was deleted from the project";
  const stages = (await getCatalog()).statuses.image_stage;
  let first = "";
  const attachments: WhatsappAttachment[] = [];
  for (const [index, file] of files.entries()) {
    const stage = stages.find((s) => s.code === file.stage)?.label ?? file.stage;
    const line = file.caption ? `${stage}: ${file.caption}` : stage;
    // The first file's caption is the message itself.
    if (index === 0) first = [text, line].filter(Boolean).join("\n\n").slice(0, WHATSAPP_CAPTION_MAX);
    const caption = index === 0 ? {} : { caption: line };
    if (file.videoKey) {
      const key = file.videoKey;
      attachments.push({ type: "video", mimetype: "video/mp4", data: await load(cache, due.messageId, key, () => storage.get(key)), ...caption });
    } else {
      // JPEG: some phones show a WebP picture as a file.
      const key = variantKeys(file.imageKey as string).full;
      const data = await load(cache, due.messageId, key, async () =>
        sharp(await storage.get(key)).resize({ width: PHOTO_EDGE, height: PHOTO_EDGE, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer(),
      );
      attachments.push({ type: "image", mimetype: "image/jpeg", data, ...caption });
    }
  }
  return { text: first, attachments };
}

const secondsOf = (problem: HttpProblem, fallback: number) => {
  const after = Number(problem.headers?.["Retry-After"]);
  return Math.min(Math.max(Number.isFinite(after) && after > 0 ? after : fallback, 60), 86_400);
};

function outcomeOf(due: Due, problem: HttpProblem): Outcome {
  switch (problem.slug) {
    case "whatsapp-limit":
      return { status: "waiting", detail: "This WhatsApp number has reached its limit. It goes out by itself later.", seconds: secondsOf(problem, 3600) };
    case "whatsapp-not-connected":
      return { status: "waiting", detail: "The WhatsApp number is not connected. It goes out once it is.", seconds: secondsOf(problem, 300) };
    case "whatsapp-not-configured":
      return { status: "waiting", detail: "The WhatsApp service refused this server. Tell an administrator.", seconds: 1800 };
    case "whatsapp-in-progress":
    case "whatsapp-timeout":
      // The same key: the service answers with what became of the first try.
      return due.attempts + 1 >= MAX_UNANSWERED
        ? { status: "unconfirmed", detail: "The WhatsApp service did not answer. Ask the donor before sending it again." }
        : { status: "waiting", detail: "The WhatsApp service did not answer. Asked again shortly.", seconds: 60 * (due.attempts + 1), unanswered: true };
    case "whatsapp-unconfirmed":
      return { status: "unconfirmed", detail: "It may have arrived. Ask the donor before sending it again." };
    default:
      return { status: "failed", detail: problem.detail ?? problem.title };
  }
}

async function sendOne(due: Due, cache: FileCache): Promise<{ outcome: Outcome; slug?: string }> {
  const sender = getWhatsappSender();
  if (!sender) return { outcome: { status: "waiting", detail: "WhatsApp sending is not set up.", seconds: 1800 }, slug: "whatsapp-not-configured" };
  if (due.attempts >= MAX_UNANSWERED) return { outcome: { status: "unconfirmed", detail: "Sending was interrupted. Ask the donor before sending it again." } };
  let ready: Awaited<ReturnType<typeof compose>>;
  let number: string | null;
  try {
    const [donor] = await donorsOfProject(db, due.projectId, due.donorId);
    if (!donor) return { outcome: { status: "failed", detail: "This donor no longer has a donation on the project" } };
    number = donor.number;
    if (!number) return { outcome: { status: "failed", detail: "This donor has no usable phone number any more" } };
    ready = await compose(due, donor.fullName, cache);
    if (typeof ready === "string") return { outcome: { status: "failed", detail: ready } };
  } catch (err) {
    logger.warn({ err, recipientId: due.id }, "could not prepare a WhatsApp message");
    return { outcome: { status: "waiting", detail: "The files could not be read. Tried again shortly.", seconds: 120, unanswered: true } };
  }
  try {
    const result = await sender.send({ from: due.from, to: number, ...ready, idempotencyKey: `hope-project-${due.id}` }, SEND_TIMEOUT_MS);
    return {
      outcome:
        result.status === "partial"
          ? { status: "partial", detail: "Only some of the files were sent", serviceId: result.id }
          : { status: "sent", serviceId: result.id },
    };
  } catch (err) {
    if (!(err instanceof HttpProblem)) {
      logger.error({ err, recipientId: due.id }, "unexpected error while sending on WhatsApp");
      return { outcome: outcomeOf(due, new HttpProblem({ status: 504, slug: "whatsapp-timeout", title: "No answer" })) };
    }
    return { outcome: outcomeOf(due, err), slug: err.slug };
  }
}

let running = false;

/** One run of the "whatsapp" queue. */
export async function sendWaiting(): Promise<{ sent: number }> {
  if (running) return { sent: 0 };
  running = true;
  const started = Date.now();
  const cache: FileCache = { files: new Map() };
  const resting: string[] = [];
  const limits = new Map<string, number>();
  let sent = 0;
  try {
    await db.execute(sql`
      UPDATE app.project_message_recipients r SET updated_at = now(),
        status = CASE WHEN r.attempts = 0 THEN 'failed' ELSE 'unconfirmed' END, detail = 'It could not be sent within 7 days'
      FROM app.project_messages m WHERE m.id = r.message_id AND r.status = 'waiting' AND m.created_at < now() - ${GIVE_UP}::interval`);
    while (Date.now() - started < RUN_MS) {
      const due = await claim(resting);
      if (!due) break;
      const { outcome, slug } = await sendOne(due, cache);
      await record(due, outcome);
      if (outcome.status === "sent" || outcome.status === "partial") sent += 1;
      if (slug === "whatsapp-not-configured") {
        // The service blocks a network after 20 refused keys: everything waits, not only this one.
        await db.execute(sql`
          UPDATE app.project_message_recipients SET next_attempt_at = GREATEST(next_attempt_at, now() + interval '30 minutes'), detail = ${outcome.detail ?? null}
          WHERE status = 'waiting'`);
        break;
      }
      const inARow = slug === "whatsapp-limit" ? (limits.get(due.from) ?? 0) + 1 : 0;
      limits.set(due.from, inARow);
      if (slug === "whatsapp-not-connected" || inARow >= LIMITS_IN_A_ROW) resting.push(due.from);
      if (gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
    }
  } finally {
    running = false;
  }
  if (sent > 0) logger.info({ sent }, "WhatsApp messages sent to project donors");
  return { sent };
}
