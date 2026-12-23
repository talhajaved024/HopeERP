import { sql, type SQL } from "drizzle-orm";
import {
  NOTIFICATION_UNREAD_CAP,
  type NotificationItem,
  type NotificationList,
  type NotificationListQuery,
} from "@hope/shared";
import { db } from "../../db/client";
import { toIso } from "../../lib/dates";
import { notFound } from "../../lib/problem";
import { ownedBy, scopeFor, type RecordScope } from "../access/scope";
import { getCatalog, type Catalog } from "../lookups/catalog";
import type { NotificationEntity, NotificationSummary } from "./events";

/** Notifications older than this are deleted by the maintenance job. */
export const NOTIFICATION_RETENTION_DAYS = 90;

/** The signed-in user reading their own notifications (never a viewed user: see routes.ts). */
export interface Reader {
  id: string;
  role: string;
}

/** One parameter holding a list (Drizzle would expand a JS array into separate parameters). */
const list = (values: readonly string[]) => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

interface Access {
  catalog: Catalog;
  kinds: string[];
  isSuper: boolean;
  /** Which records the reader sees (migrations 0043 and 0066). */
  records: RecordScope;
}

async function access(reader: Reader): Promise<Access> {
  const catalog = await getCatalog();
  const role = catalog.roles.get(reader.role);
  return {
    catalog,
    kinds: role ? [...role.notificationKinds] : [],
    isSuper: role?.isSuper ?? false,
    records: await scopeFor(reader.id, reader.role),
  };
}

/**
 * For a role that does not see all records: a notification about a donor, donation, payment or
 * import or donation form shows only when that record is in the reader's scope (a payment counts as its donation's). Shared
 * records — projects, a donor who registered online, anomalies — show as before.
 */
function ownRecordsOnly(records: RecordScope): SQL {
  const owned = (column: SQL) => ownedBy(records, column);
  return sql`(n.entity_type IS NULL
    OR n.entity_type NOT IN ('donor', 'donation', 'payment', 'import', 'submission')
    OR n.kind = 'donor_registered'
    OR (n.entity_type = 'donor' AND EXISTS (SELECT 1 FROM app.donors od WHERE od.id = n.entity_id AND ${owned(sql`od.created_by`)}))
    OR (n.entity_type = 'donation' AND EXISTS (SELECT 1 FROM app.donations od WHERE od.id = n.entity_id AND ${owned(sql`od.created_by`)}))
    OR (n.entity_type = 'payment' AND EXISTS (SELECT 1 FROM app.payments op JOIN app.donations od ON od.id = op.donation_id
                                               WHERE op.id = n.entity_id AND ${owned(sql`od.created_by`)}))
    OR (n.entity_type = 'import' AND EXISTS (SELECT 1 FROM staging.import_batches ob WHERE ob.id = n.entity_id AND ${owned(sql`ob.uploaded_by`)}))
    OR (n.entity_type = 'submission' AND EXISTS (SELECT 1 FROM app.donation_submissions os WHERE os.id = n.entity_id AND ${owned(sql`os.owner_id`)})))`;
}

/**
 * What this reader may see: kinds their role receives (and holds the permission for), not their
 * own actions, not records that have since been removed, and only their own records when their
 * role sees only its own.
 */
function visible(reader: Reader, { kinds, records }: Pick<Access, "kinds" | "records">): SQL {
  return sql`n.kind = ANY(${list(kinds)})
    AND n.actor_id IS DISTINCT FROM ${reader.id}::uuid
    AND (n.entity_type IS DISTINCT FROM 'donor'
         OR EXISTS (SELECT 1 FROM app.donors d WHERE d.id = n.entity_id AND d.deleted_at IS NULL))
    ${records.all ? sql`` : sql`AND ${ownRecordsOnly(records)}`}`;
}

const readThrough = (reader: Reader) =>
  sql`COALESCE((SELECT c.read_through FROM app.notification_cursors c WHERE c.user_id = ${reader.id}::uuid), 0)`;

interface Row extends Record<string, unknown> {
  id: string;
  kind: string;
  created_at: string;
  entity_type: NotificationEntity | null;
  entity_id: string | null;
  summary: NotificationSummary;
  actor_name: string | null;
  actor_super: boolean;
  read: boolean;
}

function href(row: Row): string | null {
  if (!row.entity_id) return null;
  switch (row.entity_type) {
    case "donor":
      return `/donors/${row.entity_id}`;
    case "donation":
      return `/donations/${row.entity_id}`;
    case "payment":
      return row.summary.donationId ? `/donations/${row.summary.donationId}` : "/payments";
    case "project":
      return `/projects/${row.entity_id}`;
    case "submission":
      return `/donations/submissions/${row.entity_id}`;
    // The entity is the project whose photos or families wait.
    case "media_review":
      return `/media-review?project=${row.entity_id}`;
    case "family_review":
      return `/media-review?tab=families&project=${row.entity_id}`;
    case "import":
      return "/admin/import";
    case "anomaly":
      return "/admin/anomalies";
    default:
      return null;
  }
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The second line, worded from the database's labels at read time. */
function detail(row: Row, catalog: Catalog): string | null {
  const s = row.summary;
  switch (row.kind) {
    case "payment_recorded":
      return s.method ? (catalog.paymentMethods.find((m) => m.code === s.method)?.label ?? s.method) : null;
    case "import_committed":
      return s.counts
        ? [plural(s.counts.donors, "new donor", "new donors"), plural(s.counts.donations, "donation", "donations"), plural(s.counts.payments, "payment", "payments")].join(" · ")
        : null;
    case "anomaly_detected": {
      const severity = catalog.statuses.anomaly_severity.find((o) => o.code === s.severity)?.label;
      return [s.subject, severity ? `${severity} severity` : null].filter(Boolean).join(" · ") || null;
    }
    default:
      return s.code ?? null;
  }
}

function subject(row: Row, catalog: Catalog): string | null {
  if (row.kind === "anomaly_detected") {
    return catalog.statuses.anomaly_kind.find((o) => o.code === row.summary.anomalyKind)?.label ?? row.summary.anomalyKind ?? null;
  }
  return row.summary.subject ?? null;
}

function toItem(row: Row, catalog: Catalog, readerIsSuper: boolean): NotificationItem {
  const kind = catalog.notificationKinds.get(row.kind);
  return {
    id: row.id,
    kind: row.kind,
    label: kind?.label ?? row.kind,
    tone: kind?.tone ?? "neutral",
    subject: subject(row, catalog),
    detail: detail(row, catalog),
    amount: row.summary.amount ?? null,
    currency: row.summary.currency ?? null,
    href: href(row),
    // A super admin is invisible to everyone else: the action is shown, the name is not.
    actorName: row.actor_super && !readerIsSuper ? null : row.actor_name,
    createdAt: toIso(row.created_at),
    read: row.read,
  };
}

/**
 * Only the newest this-many visible notifications can count as unread. This bounds the work
 * per request (a backward index scan of at most this many rows) however long the history is
 * and however many were marked read one by one; anything older than the newest 500 is history.
 */
export const UNREAD_WINDOW = 500;

async function unreadCount(reader: Reader, scope: Pick<Access, "kinds" | "records">): Promise<number> {
  const result = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (
      SELECT recent.id FROM (
        SELECT n.id FROM app.notifications n
        WHERE ${visible(reader, scope)} AND n.id > ${readThrough(reader)}
        ORDER BY n.id DESC
        LIMIT ${UNREAD_WINDOW}
      ) AS recent
      WHERE NOT EXISTS (SELECT 1 FROM app.notification_reads r WHERE r.user_id = ${reader.id}::uuid AND r.notification_id = recent.id)
      LIMIT ${NOTIFICATION_UNREAD_CAP}
    ) AS unread`);
  return result.rows[0]?.n ?? 0;
}

export async function listNotifications(reader: Reader, query: NotificationListQuery): Promise<NotificationList> {
  const scope = await access(reader);
  const { catalog, isSuper } = scope;
  if (scope.kinds.length === 0) return { enabled: false, data: [], unreadCount: 0, nextCursor: null };

  const before = query.before ? sql`AND n.id < ${query.before}::bigint` : sql``;
  const [rows, unread] = await Promise.all([
    db.execute<Row>(sql`
      SELECT n.id::text AS id, n.kind, n.created_at::text AS created_at, n.entity_type, n.entity_id::text AS entity_id,
             n.summary, u.full_name AS actor_name, COALESCE(ar.is_super, false) AS actor_super,
             (n.id <= ${readThrough(reader)} OR r.notification_id IS NOT NULL) AS read
      FROM app.notifications n
      LEFT JOIN app.users u ON u.id = n.actor_id
      LEFT JOIN app.roles ar ON ar.code = u.role
      LEFT JOIN app.notification_reads r ON r.user_id = ${reader.id}::uuid AND r.notification_id = n.id
      WHERE ${visible(reader, scope)} ${before}
      ORDER BY n.id DESC
      LIMIT ${query.limit + 1}`),
    unreadCount(reader, scope),
  ]);
  const page = rows.rows.slice(0, query.limit);
  return {
    enabled: true,
    data: page.map((row) => toItem(row, catalog, isSuper)),
    unreadCount: unread,
    nextCursor: rows.rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

/** Marks one notification read. Only one this reader can see; anything else is "not found". */
export async function markRead(reader: Reader, id: string): Promise<void> {
  const scope = await access(reader);
  if (scope.kinds.length === 0) throw notFound("Notification");
  const result = await db.execute(sql`
    INSERT INTO app.notification_reads (user_id, notification_id)
    SELECT ${reader.id}::uuid, n.id FROM app.notifications n
    WHERE n.id = ${id}::bigint AND ${visible(reader, scope)}
    ON CONFLICT (user_id, notification_id) DO NOTHING
    RETURNING notification_id`);
  if (result.rowCount === 0) {
    // Already read (conflict) is fine; invisible or unknown is not.
    const exists = await db.execute(sql`
      SELECT 1 FROM app.notifications n WHERE n.id = ${id}::bigint AND ${visible(reader, scope)}`);
    if (exists.rows.length === 0) throw notFound("Notification");
  }
}

/** "Mark all read": moves the reader's cursor to the newest notification they can see. */
export async function markAllRead(reader: Reader): Promise<void> {
  const scope = await access(reader);
  if (scope.kinds.length === 0) return;
  await db.execute(sql`
    INSERT INTO app.notification_cursors (user_id, read_through)
    SELECT ${reader.id}::uuid, COALESCE(max(n.id), 0) FROM app.notifications n WHERE ${visible(reader, scope)}
    ON CONFLICT (user_id) DO UPDATE
      SET read_through = GREATEST(app.notification_cursors.read_through, EXCLUDED.read_through), updated_at = now()`);
  // Individual marks at or below the cursor are now redundant.
  await db.execute(sql`
    DELETE FROM app.notification_reads r
    USING app.notification_cursors c
    WHERE r.user_id = ${reader.id}::uuid AND c.user_id = r.user_id AND r.notification_id <= c.read_through`);
}

/** Maintenance: notifications (and their read marks, by cascade) older than the retention. */
export async function purgeNotifications(): Promise<{ deleted: number }> {
  const result = await db.execute(sql`
    DELETE FROM app.notifications WHERE created_at < now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})`);
  return { deleted: result.rowCount ?? 0 };
}
