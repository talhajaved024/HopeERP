import { sql, type SQL } from "drizzle-orm";
import {
  ORG_TIME_ZONE,
  type Announcement,
  type AnnouncementCreate,
  type AnnouncementList,
  type AnnouncementStatus,
  type AnnouncementUpdate,
  type DonorAnnouncement,
  type DonorAnnouncementList,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { withAuditTx, type Actor } from "../../db/tx";
import { toIso, toIsoOrNull } from "../../lib/dates";
import { conflict, notFound, validationFailed } from "../../lib/problem";
import { getCatalog } from "../lookups/catalog";

/**
 * Announcements from the club to its donors (migration 0037). Staff with `announcements:manage`
 * write them; every donor with a portal account sees the ones that are live. Nothing is deleted:
 * an announcement is withdrawn, and the row trigger keeps every version in the audit log.
 */
const STAFF_LIST_MAX = 100;
/** A donor is shown at most this many at once; older ones are history by then. */
const DONOR_LIST_MAX = 50;

/** Today's calendar date for the club ("show until" is a date, not a moment). */
const TODAY = sql`(now() AT TIME ZONE ${ORG_TIME_ZONE}::text)::date`;
/** Shown to donors: not withdrawn, and not past its last day. */
const LIVE = sql`a.withdrawn_at IS NULL AND (a.expires_on IS NULL OR a.expires_on >= ${TODAY})`;

function todayForTheClub(): string {
  // en-CA formats a date as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIME_ZONE }).format(new Date());
}

interface Row extends Record<string, unknown> {
  id: string;
  title: string;
  body: string;
  status: AnnouncementStatus;
  published_at: string;
  expires_on: string | null;
  withdrawn_at: string | null;
  author_name: string | null;
  author_super: boolean;
  read_count: number;
}

function toAnnouncement(row: Row, readerIsSuper: boolean): Announcement {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    status: row.status,
    publishedAt: toIso(row.published_at),
    expiresOn: row.expires_on,
    withdrawnAt: toIsoOrNull(row.withdrawn_at),
    // A super admin is invisible to everyone else: the announcement is shown, the name is not.
    authorName: row.author_super && !readerIsSuper ? null : row.author_name,
    readCount: row.read_count,
  };
}

function select(where: SQL): SQL {
  return sql`
    SELECT a.id::text AS id, a.title, a.body,
           CASE WHEN a.withdrawn_at IS NOT NULL THEN 'withdrawn'
                WHEN a.expires_on < ${TODAY} THEN 'expired'
                ELSE 'live' END AS status,
           a.published_at::text AS published_at, a.expires_on::text AS expires_on, a.withdrawn_at::text AS withdrawn_at,
           u.full_name AS author_name, COALESCE(r.is_super, false) AS author_super,
           (SELECT count(*)::int FROM app.announcement_reads x WHERE x.announcement_id = a.id) AS read_count
    FROM app.announcements a
    JOIN app.users u ON u.id = a.created_by
    LEFT JOIN app.roles r ON r.code = u.role
    WHERE ${where}
    ORDER BY a.published_at DESC, a.id DESC
    LIMIT ${STAFF_LIST_MAX}`;
}

async function isSuper(role: string): Promise<boolean> {
  return (await getCatalog()).roles.get(role)?.isSuper ?? false;
}

async function one(ex: Executor, id: string, readerRole: string): Promise<Announcement> {
  const row = (await ex.execute<Row>(select(sql`a.id = ${id}::uuid`))).rows[0];
  if (!row) throw notFound("Announcement");
  return toAnnouncement(row, await isSuper(readerRole));
}

function checkLastDay(expiresOn: string | null | undefined): void {
  if (expiresOn && expiresOn < todayForTheClub()) {
    throw validationFailed([{ path: "expiresOn", message: "Choose today or a later date" }]);
  }
}

// ---------- Staff ------------------------------------------------------

export async function listAnnouncements(readerRole: string): Promise<AnnouncementList> {
  const [rows, audience, readerIsSuper] = await Promise.all([
    db.execute<Row>(select(sql`true`)),
    // Who an announcement reaches: accounts that can sign in (confirmed, active, donor record kept).
    db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM app.donor_accounts acc
      JOIN app.donors d ON d.id = acc.donor_id AND d.deleted_at IS NULL
      WHERE acc.is_active AND acc.email_verified_at IS NOT NULL`),
    isSuper(readerRole),
  ]);
  return { data: rows.rows.map((row) => toAnnouncement(row, readerIsSuper)), audience: audience.rows[0]?.n ?? 0 };
}

/** Published at once: there are no drafts. */
export function createAnnouncement(body: AnnouncementCreate, actor: Actor & { id: string }, readerRole: string): Promise<Announcement> {
  checkLastDay(body.expiresOn);
  return withAuditTx(actor, async (tx) => {
    const inserted = await tx.execute<{ id: string }>(sql`
      INSERT INTO app.announcements (title, body, expires_on, created_by)
      VALUES (${body.title}, ${body.body}, ${body.expiresOn ?? null}::date, ${actor.id}::uuid)
      RETURNING id::text AS id`);
    const id = inserted.rows[0]?.id;
    if (!id) throw new Error("Announcement insert returned no row");
    return one(tx, id, readerRole);
  });
}

/**
 * Corrects a published announcement. Donors who already read it are not asked to read it again:
 * for news that changed, withdraw it and publish a new one.
 */
export function updateAnnouncement(id: string, patch: AnnouncementUpdate, actor: Actor & { id: string }, readerRole: string): Promise<Announcement> {
  if (patch.expiresOn !== undefined) checkLastDay(patch.expiresOn);
  return withAuditTx(actor, async (tx) => {
    const current = (await tx.execute<{ withdrawn: boolean }>(sql`
      SELECT withdrawn_at IS NOT NULL AS withdrawn FROM app.announcements WHERE id = ${id}::uuid FOR UPDATE`)).rows[0];
    if (!current) throw notFound("Announcement");
    if (current.withdrawn) throw conflict("A withdrawn announcement cannot be changed. Publish a new one instead.");

    const sets: SQL[] = [sql`updated_by = ${actor.id}::uuid`];
    if (patch.title !== undefined) sets.push(sql`title = ${patch.title}`);
    if (patch.body !== undefined) sets.push(sql`body = ${patch.body}`);
    if (patch.expiresOn !== undefined) sets.push(sql`expires_on = ${patch.expiresOn}::date`);
    await tx.execute(sql`UPDATE app.announcements SET ${sql.join(sets, sql`, `)} WHERE id = ${id}::uuid`);
    return one(tx, id, readerRole);
  });
}

/** Stops showing it to donors. Kept on record; cannot be undone. Withdrawing twice changes nothing. */
export function withdrawAnnouncement(id: string, actor: Actor & { id: string }, readerRole: string): Promise<Announcement> {
  return withAuditTx(actor, async (tx) => {
    const current = (await tx.execute(sql`SELECT 1 FROM app.announcements WHERE id = ${id}::uuid FOR UPDATE`)).rows[0];
    if (!current) throw notFound("Announcement");
    await tx.execute(sql`
      UPDATE app.announcements SET withdrawn_at = now(), withdrawn_by = ${actor.id}::uuid, updated_by = ${actor.id}::uuid
      WHERE id = ${id}::uuid AND withdrawn_at IS NULL`);
    return one(tx, id, readerRole);
  });
}

// ---------- Donors -----------------------------------------------------

interface DonorRow extends Record<string, unknown> {
  id: string;
  title: string;
  body: string;
  published_at: string;
  read: boolean;
}

/** What a signed-in donor is shown: only live announcements, with their own read marks. */
export async function listForDonor(accountId: string): Promise<DonorAnnouncementList> {
  const rows = await db.execute<DonorRow>(sql`
    SELECT a.id::text AS id, a.title, a.body, a.published_at::text AS published_at, (r.account_id IS NOT NULL) AS read
    FROM app.announcements a
    LEFT JOIN app.announcement_reads r ON r.announcement_id = a.id AND r.account_id = ${accountId}::uuid
    WHERE ${LIVE}
    ORDER BY a.published_at DESC, a.id DESC
    LIMIT ${DONOR_LIST_MAX}`);
  const data = rows.rows.map(
    (row): DonorAnnouncement => ({ id: row.id, title: row.title, body: row.body, publishedAt: toIso(row.published_at), read: row.read }),
  );
  return { data, unreadCount: data.filter((item) => !item.read).length };
}

/** Marks one live announcement as read by this donor. Anything else is "not found". */
export async function markReadByDonor(accountId: string, id: string): Promise<void> {
  const inserted = await db.execute(sql`
    INSERT INTO app.announcement_reads (announcement_id, account_id)
    SELECT a.id, ${accountId}::uuid FROM app.announcements a WHERE a.id = ${id}::uuid AND ${LIVE}
    ON CONFLICT (announcement_id, account_id) DO NOTHING`);
  if (inserted.rowCount === 0) {
    // Already read (conflict) is fine; unknown, withdrawn or expired is not.
    const live = await db.execute(sql`SELECT 1 FROM app.announcements a WHERE a.id = ${id}::uuid AND ${LIVE}`);
    if (live.rows.length === 0) throw notFound("Announcement");
  }
}

export async function markAllReadByDonor(accountId: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO app.announcement_reads (announcement_id, account_id)
    SELECT a.id, ${accountId}::uuid FROM app.announcements a WHERE ${LIVE}
    ON CONFLICT (announcement_id, account_id) DO NOTHING`);
}
