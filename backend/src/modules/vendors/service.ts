import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type {
  Paginated,
  Vendor,
  VendorCreate,
  VendorImageSlot,
  VendorListItem,
  VendorListQuery,
  VendorMissing,
  VendorRef,
  VendorUpdate,
} from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { projects, vendors } from "../../db/tables";
import { withAuditTx, type Actor } from "../../db/tx";
import { decryptField, encryptField } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { createdBefore, createOnce, type CreateRequest } from "../../lib/once";
import { assertUnchanged, conflict, notFound, validationFailed } from "../../lib/problem";
import { openField, phoneLookup } from "../donors/contacts";
import { publishImage, removeImages, removeUploads, signImage } from "./images";
import { endSignIns } from "./portal-access";

const CURSOR_SCOPE = "vendors";

const columns = {
  id: vendors.id,
  vendorCode: vendors.vendorCode,
  name: vendors.name,
  phoneEnc: vendors.phoneEnc,
  bankName: vendors.bankName,
  accountTitleEnc: vendors.accountTitleEnc,
  accountNumberEnc: vendors.accountNumberEnc,
  photoKey: vendors.photoKey,
  cnicFrontKey: vendors.cnicFrontKey,
  cnicBackKey: vendors.cnicBackKey,
  isActive: vendors.isActive,
  createdAt: vendors.createdAt,
  updatedAt: vendors.updatedAt,
  revision: vendors.revision,
  projectCount: sql<number>`(SELECT count(*)::int FROM app.projects p WHERE p.vendor_id = "app"."vendors"."id")`,
};
const selectVendors = (ex: Executor) => ex.select(columns).from(vendors);
type VendorRow = Awaited<ReturnType<typeof selectVendors>>[number];

function missingFrom(row: VendorRow): VendorMissing[] {
  const missing: VendorMissing[] = [];
  if (!row.photoKey) missing.push("photo");
  if (!row.cnicFrontKey) missing.push("cnic_front");
  if (!row.cnicBackKey) missing.push("cnic_back");
  if (!row.bankName || !row.accountTitleEnc || !row.accountNumberEnc) missing.push("bank");
  return missing;
}

async function toListItem(row: VendorRow): Promise<VendorListItem> {
  return {
    id: row.id,
    vendorCode: row.vendorCode,
    name: row.name,
    phone: decryptField(row.phoneEnc),
    isActive: row.isActive,
    photo: await signImage(row.photoKey),
    missing: missingFrom(row),
    projectCount: row.projectCount,
    createdAt: toIso(row.createdAt),
  };
}

const likeLiteral = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listVendors(query: VendorListQuery): Promise<Paginated<VendorListItem>> {
  const where: SQL[] = [];
  const cursor = decodeCursor(CURSOR_SCOPE, query.cursor);
  if (query.active) where.push(eq(vendors.isActive, query.active === "true"));
  if (query.search) {
    const text = likeLiteral(query.search);
    where.push(sql`(${vendors.name} ILIKE ${`%${text}%`} OR ${vendors.vendorCode} ILIKE ${`${text}%`})`);
  }
  if (cursor) where.push(sql`(${vendors.createdAt}, ${vendors.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`);
  const rows = await selectVendors(db)
    .where(and(...where))
    .orderBy(desc(vendors.createdAt), desc(vendors.id))
    .limit(query.limit + 1);
  const page = toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.createdAt, r.id], (r) => r);
  return { ...page, data: await Promise.all(page.data.map(toListItem)) };
}

/** Name and ID of the vendors a project can be given. Open to all staff who see projects: nothing else may be added here. */
export async function vendorOptions(): Promise<{ data: VendorRef[] }> {
  const data = await db
    .select({ id: vendors.id, vendorCode: vendors.vendorCode, name: vendors.name })
    .from(vendors)
    .where(eq(vendors.isActive, true))
    .orderBy(asc(sql`lower(${vendors.name})`), asc(vendors.vendorCode));
  return { data };
}

export async function getVendor(id: string): Promise<Vendor> {
  const [row] = await selectVendors(db).where(eq(vendors.id, id)).limit(1);
  if (!row) throw notFound("Vendor");
  const [item, cnicFront, cnicBack, projectRows] = await Promise.all([
    toListItem(row),
    signImage(row.cnicFrontKey),
    signImage(row.cnicBackKey),
    db
      .select({ id: projects.id, projectCode: projects.projectCode, title: projects.title, status: projects.status })
      .from(projects)
      .where(eq(projects.vendorId, id))
      .orderBy(desc(projects.createdAt)),
  ]);
  return {
    ...item,
    bankName: row.bankName,
    accountTitle: openField(row.accountTitleEnc),
    accountNumber: openField(row.accountNumberEnc),
    cnicFront,
    cnicBack,
    projects: projectRows,
    updatedAt: toIso(row.updatedAt),
    revision: row.revision,
  };
}

const IMAGE_FIELDS = [
  ["photoKey", "photo"],
  ["cnicFrontKey", "cnic_front"],
  ["cnicBackKey", "cnic_back"],
] as const satisfies readonly (readonly [string, VendorImageSlot])[];
type ImageField = (typeof IMAGE_FIELDS)[number][0];
type ImageKeys = Partial<Record<ImageField, string | null>>;

/**
 * Publishes the uploads named in `input`, then runs `write` with their stored keys. When anything
 * fails nothing is left published, and the uploads stay so the same form can be sent again.
 */
async function withImages<T>(vendorId: string, input: ImageKeys, write: (keys: ImageKeys) => Promise<T>): Promise<T> {
  const keys: ImageKeys = {};
  const published: string[] = [];
  const uploads: string[] = [];
  let result: T;
  try {
    // One after the other: three large photos at once would hold a lot of memory.
    for (const [field, slot] of IMAGE_FIELDS) {
      const value = input[field];
      if (value === undefined) continue;
      keys[field] = value === null ? null : await publishImage(vendorId, slot, value, field);
      if (value !== null) {
        uploads.push(value);
        published.push(keys[field] as string);
      }
    }
    result = await write(keys);
  } catch (err) {
    await removeImages(published);
    throw err;
  }
  await removeUploads(uploads);
  return result;
}

/** True when `next` really differs: sealing the same text again would look like a change in the audit log. */
const differs = (next: string | null | undefined, stored: Buffer | null) => next !== undefined && next !== openField(stored);
const seal = (value: string | null | undefined) => (value ? encryptField(value) : null);

/**
 * One vendor per phone number, switched-off vendors included (owner's rule, 21 Dec 2026): switch the
 * old one on again instead. The unique index decides between two saves at the same moment.
 */
async function assertPhoneFree(tx: Executor, phone: string, exceptId?: string): Promise<void> {
  const hash = phoneLookup(phone);
  const rows = await tx
    .select({ vendorCode: vendors.vendorCode, name: vendors.name, phoneEnc: vendors.phoneEnc, phoneHash: vendors.phoneHash })
    .from(vendors)
    // Vendors saved by an earlier release have no hash yet: their number is read instead.
    .where(and(or(eq(vendors.phoneHash, hash), isNull(vendors.phoneHash)), exceptId ? ne(vendors.id, exceptId) : undefined));
  const taken = rows.find((r) => r.phoneHash !== null || phoneLookup(decryptField(r.phoneEnc)).equals(hash));
  if (!taken) return;
  const message = `This phone number is already on vendor ${taken.vendorCode} (${taken.name})`;
  throw conflict(message, [{ path: "phone", message }]);
}

/** One vendor per opened form (`idempotencyKey`), however often it is sent. */
export async function createVendor(input: VendorCreate, actor: Actor & { id: string }, idempotencyKey?: string): Promise<{ vendor: Vendor; replayed: boolean }> {
  const request: CreateRequest = { key: idempotencyKey, kind: "vendor", userId: actor.id, body: input };
  const earlier = await createdBefore(db, request);
  if (earlier) return { vendor: await getVendor(earlier), replayed: true };
  try {
    return { vendor: await insertVendor(input, actor, request), replayed: false };
  } catch (err) {
    // Sent twice at once: the other request saved it and used up the images while this one ran.
    const saved = await createdBefore(db, request);
    if (saved) return { vendor: await getVendor(saved), replayed: true };
    throw err;
  }
}

async function insertVendor(input: VendorCreate, actor: Actor & { id: string }, request: CreateRequest): Promise<Vendor> {
  const id = randomUUID();
  await withImages(id, input, (keys) =>
    withAuditTx(actor, async (tx) => {
      const { replayed } = await createOnce(tx, request, async () => {
        await assertPhoneFree(tx, input.phone);
        await tx.insert(vendors).values({
          id,
          vendorCode: sql`app.next_vendor_code()`,
          name: input.name,
          phoneEnc: encryptField(input.phone),
          phoneHash: phoneLookup(input.phone),
          bankName: input.bankName ?? null,
          accountTitleEnc: seal(input.accountTitle),
          accountNumberEnc: seal(input.accountNumber),
          ...keys,
          createdBy: actor.id,
        });
        return id;
      });
      // Thrown so that withImages takes back what it published; createVendor then answers with the saved vendor.
      if (replayed) throw new Error("This vendor form was saved by another request");
    }),
  );
  return getVendor(id);
}

export async function updateVendor(id: string, patch: VendorUpdate, actor: Actor): Promise<Vendor> {
  const [exists] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, id)).limit(1);
  if (!exists) throw notFound("Vendor");
  const replaced = await withImages(id, patch, (keys) =>
    withAuditTx(actor, async (tx) => {
      const [current] = await tx
        .select({
          revision: vendors.revision,
          phoneEnc: vendors.phoneEnc,
          accountTitleEnc: vendors.accountTitleEnc,
          accountNumberEnc: vendors.accountNumberEnc,
          photoKey: vendors.photoKey,
          cnicFrontKey: vendors.cnicFrontKey,
          cnicBackKey: vendors.cnicBackKey,
        })
        .from(vendors)
        .where(eq(vendors.id, id))
        .for("update");
      if (!current) throw notFound("Vendor");
      assertUnchanged("vendor", patch.expectedRevision, current.revision);
      const newPhone = patch.phone !== undefined && differs(patch.phone, current.phoneEnc) ? patch.phone : undefined;
      // The same number written differently is not a new claim on it.
      if (newPhone && !phoneLookup(newPhone).equals(phoneLookup(decryptField(current.phoneEnc)))) await assertPhoneFree(tx, newPhone, id);
      await tx
        .update(vendors)
        .set({
          updatedAt: sql`now()`,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(newPhone ? { phoneEnc: encryptField(newPhone), phoneHash: phoneLookup(newPhone) } : {}),
          ...(patch.bankName !== undefined ? { bankName: patch.bankName } : {}),
          ...(differs(patch.accountTitle, current.accountTitleEnc) ? { accountTitleEnc: seal(patch.accountTitle) } : {}),
          ...(differs(patch.accountNumber, current.accountNumberEnc) ? { accountNumberEnc: seal(patch.accountNumber) } : {}),
          ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
          ...keys,
        })
        .where(eq(vendors.id, id));
      if (patch.isActive === false) await endSignIns(tx, id);
      return IMAGE_FIELDS.flatMap(([field]) => (keys[field] !== undefined && current[field] ? [current[field]] : []));
    }),
  );
  await removeImages(replaced);
  return getVendor(id);
}

/** A project can be given any vendor that is switched on. Called when the project's vendor changes. */
export async function assertVendorOffered(ex: Executor, vendorId: string): Promise<void> {
  const [row] = await ex.select({ isActive: vendors.isActive }).from(vendors).where(eq(vendors.id, vendorId)).limit(1);
  if (!row?.isActive) throw validationFailed([{ path: "vendorId", message: "Choose a vendor from the list" }]);
}
