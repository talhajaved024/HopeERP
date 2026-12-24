/** Vendor accounts, photos, videos and families in review, and what becomes visible when (migration 0067). */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  COOKIE_VENDOR_ACCESS,
  COOKIE_VENDOR_CSRF,
  COOKIE_VENDOR_REFRESH,
  CSRF_HEADER,
  type FamilyInReview,
  type FamilySubmission,
  type ImagePresigned,
  type Paginated,
  type Project,
  type ProjectDetail,
  type ProjectImage,
  type ProjectUpload,
  type ProjectVideo,
  type UploadInReview,
  type Vendor,
  type VendorAccessCodeIssued,
  type VendorPortalAccess,
  type VendorProject,
  type VendorProjectDetail,
} from "@hope/shared";
import { drainJobs, enqueue, holdJobs } from "../../src/jobs/queue";
import { setStorage } from "../../src/lib/storage";
import { setVideoConverter, UnusableVideoError } from "../../src/lib/video";
import { purgeFamilies } from "../../src/modules/media-review/families";
import { processUpload, purgeUploads } from "../../src/modules/media-review/uploads";
import { flushSecurityEvents } from "../../src/modules/security/monitor";
import { asOperator, Client, clientFor, fundProject, memoryStorage, query, slug, uniquePhone } from "../helpers";

const { storage, objects } = memoryStorage();
const P = "/v1/vendor-portal";
const PASSWORD = "vendor passphrase 2026";
const jpeg = (background = "teal") => sharp({ create: { width: 900, height: 600, channels: 3, background } }).withExif({ IFD0: { Copyright: "PRIVATE-EXIF-MARKER" } }).jpeg().toBuffer();
/** An iPhone's file: QuickTime, which a browser would not play. */
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypqt  "), Buffer.alloc(64)]);

let manager: Client;
let assistant: Client;
let pm: Client;
let otherPm: Client;
let finance: Client;
let viewer: Client;
let vendor: Vendor;
let project: Project;
let signedIn: Client;

/** A vendor's browser: sends the vendor session's own CSRF token. */
const send = (client: Client, method: "post" | "delete", url: string, body?: unknown, headers: Record<string, string> = {}) =>
  client.send(method, `${P}${url}`, body, { [CSRF_HEADER]: client.cookies.get(COOKIE_VENDOR_CSRF) ?? "", ...headers });

async function newVendor(name = "Test Vendor"): Promise<Vendor> {
  const res = await manager.post("/v1/vendors", { name, phone: uniquePhone() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Vendor;
}
async function newProject(vendorId?: string): Promise<Project> {
  const res = await pm.post("/v1/projects", { title: "Water pump", projectType: "Water pump", ...(vendorId ? { vendorId } : {}) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Project;
}
const giveCode = async (id: string) => (await manager.post(`/v1/vendors/${id}/portal-access/code`)).body as VendorAccessCodeIssued;
async function signInVendor(of: Vendor): Promise<Client> {
  const { code } = await giveCode(of.id);
  const client = new Client();
  const res = await client.post(`${P}/auth/setup`, { vendorCode: of.vendorCode, code, password: PASSWORD, confirmPassword: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return client;
}

async function upload(client: Client, projectId: string, body: Buffer, options: { mimeType?: string; stage?: string; caption?: string } = {}): Promise<UploadInReview> {
  const mimeType = options.mimeType ?? "image/jpeg";
  const presigned = await send(client, "post", `/projects/${projectId}/uploads/presign`, { mimeType, bytes: body.length, stage: options.stage ?? "before" });
  expect(presigned.status, JSON.stringify(presigned.body)).toBe(201);
  const { key } = presigned.body as ImagePresigned;
  await storage.put(key, body, mimeType);
  const res = await send(client, "post", `/projects/${projectId}/uploads`, { key, caption: options.caption });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await drainJobs();
  return res.body as UploadInReview;
}
const detail = async (client = signedIn, id = project.id) => (await client.get(`${P}/projects/${id}`)).body as VendorProjectDetail;
const waiting = async (id = project.id) => ((await manager.get(`/v1/project-uploads?projectId=${id}&limit=100`)).body as Paginated<ProjectUpload>).data;
const photos = async (client: Client, id = project.id) => ((await client.get(`/v1/projects/${id}/images`)).body as { data: ProjectImage[] }).data;
const videosOf = async (client: Client, id = project.id) => ((await client.get(`/v1/projects/${id}/videos`)).body as { data: ProjectVideo[] }).data;

beforeAll(async () => {
  setStorage(storage);
  setVideoConverter({
    async convert(input, container, dir) {
      if (container !== "mov") throw new UnusableVideoError("The file has no video in it");
      expect(input).toContain(dir);
      await writeFile(path.join(dir, "video.mp4"), Buffer.from("converted"));
      await writeFile(path.join(dir, "poster.png"), await sharp({ create: { width: 1280, height: 720, channels: 3, background: "navy" } }).png().toBuffer());
      return { widthPx: 1280, heightPx: 720, durationSeconds: 42 };
    },
  });
  ({ client: manager } = await clientFor("admin"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: otherPm } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  ({ client: viewer } = await clientFor("viewer"));
  vendor = await newVendor();
  project = await newProject(vendor.id);
  signedIn = await signInVendor(vendor);
});

describe("a vendor's account", () => {
  it("is opened with a one-time code: check, choose a password, sign in with the Vendor ID", async () => {
    const mine = await newVendor("Code Vendor");
    const access = async () => (await manager.get(`/v1/vendors/${mine.id}/portal-access`)).body as VendorPortalAccess;
    expect(await access()).toEqual({ status: "none", account: null, code: null });

    const issued = await giveCode(mine.id);
    expect(issued).toMatchObject({ vendorCode: mine.vendorCode, name: "Code Vendor", resetsExistingAccount: false });
    expect(issued.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(await access()).toMatchObject({ status: "code_issued", code: { attemptsLeft: 5, createdByName: "Test admin" } });
    expect(JSON.stringify(await access())).not.toContain(issued.code);

    const client = new Client();
    const typed = { vendorCode: mine.vendorCode.toLowerCase().replace("-", " "), code: issued.code.toLowerCase() };
    const checked = await client.post(`${P}/auth/setup/check`, typed);
    expect([checked.status, checked.body.name]).toEqual([200, "Code Vendor"]);
    const done = await client.post(`${P}/auth/setup`, { ...typed, password: PASSWORD, confirmPassword: PASSWORD });
    expect(done.body).toEqual({ vendor: { vendorId: mine.id, vendorCode: mine.vendorCode, name: "Code Vendor" } });
    expect((await client.get(`${P}/me`)).body).toEqual(done.body.vendor);
    expect(await access()).toMatchObject({ status: "active", code: null, account: { lastLoginAt: expect.any(String) } });
    // The code worked once.
    expect((await new Client().post(`${P}/auth/setup`, { ...typed, password: PASSWORD, confirmPassword: PASSWORD })).status).toBe(422);

    const again = new Client();
    expect((await again.post(`${P}/auth/login`, { vendorCode: mine.vendorCode, password: PASSWORD })).status).toBe(200);
    expect((await again.get(`${P}/me`)).status).toBe(200);
  });

  it("answers every refused sign-in the same, and a fifth wrong code cancels the code", async () => {
    const mine = await newVendor();
    await signInVendor(mine);
    const wrong = await new Client().post(`${P}/auth/login`, { vendorCode: mine.vendorCode, password: "not the password" });
    const unknown = await new Client().post(`${P}/auth/login`, { vendorCode: "VN-999999", password: "not the password" });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body.detail).toBe(unknown.body.detail);

    const { code } = await giveCode(mine.id);
    const guess = code.startsWith("A") ? "BBBB-BBBB" : "AAAA-AAAA";
    for (let i = 0; i < 5; i++) expect((await new Client().post(`${P}/auth/setup/check`, { vendorCode: mine.vendorCode, code: guess })).status).toBe(422);
    expect((await new Client().post(`${P}/auth/setup/check`, { vendorCode: mine.vendorCode, code })).status).toBe(422);
  });

  it("locks after five wrong passwords, even for the right one", async () => {
    const mine = await newVendor();
    await signInVendor(mine);
    for (let i = 0; i < 5; i++) await new Client().post(`${P}/auth/login`, { vendorCode: mine.vendorCode, password: "not the password" });
    expect((await new Client().post(`${P}/auth/login`, { vendorCode: mine.vendorCode, password: PASSWORD })).status).toBe(401);
  });

  it("ends at once when the access is removed or the vendor is switched off; a new code opens it again", async () => {
    const mine = await newVendor();
    const first = await signInVendor(mine);
    expect((await manager.delete(`/v1/vendors/${mine.id}/portal-access`)).status).toBe(204);
    expect((await first.get(`${P}/me`)).status).toBe(401);
    expect((await manager.get(`/v1/vendors/${mine.id}/portal-access`)).body.status).toBe("inactive");
    expect((await new Client().post(`${P}/auth/login`, { vendorCode: mine.vendorCode, password: PASSWORD })).status).toBe(401);

    const second = await signInVendor(mine);
    expect((await second.get(`${P}/me`)).status).toBe(200);
    const { revision } = (await manager.get(`/v1/vendors/${mine.id}`)).body as Vendor;
    expect((await manager.patch(`/v1/vendors/${mine.id}`, { isActive: false, expectedRevision: revision })).status).toBe(200);
    expect((await second.get(`${P}/me`)).status).toBe(401);
    expect((await manager.post(`/v1/vendors/${mine.id}/portal-access/code`)).status).toBe(409);
  });

  it("a new password signs out the other devices; a refresh token works once", async () => {
    const mine = await newVendor();
    const phone = await signInVendor(mine);
    const other = await signInVendor(mine);
    expect((await phone.get(`${P}/me`)).status).toBe(401);

    const old = other.cookies.get(COOKIE_VENDOR_REFRESH) as string;
    expect((await send(other, "post", "/auth/refresh")).status).toBe(204);
    expect((await other.get(`${P}/me`)).status).toBe(200);
    const thief = new Client();
    thief.cookies.set(COOKIE_VENDOR_REFRESH, old);
    thief.cookies.set(COOKIE_VENDOR_CSRF, other.cookies.get(COOKIE_VENDOR_CSRF) as string);
    expect((await send(thief, "post", "/auth/refresh")).status).toBe(401);
    // The stolen token ends the whole sign-in.
    expect((await other.get(`${P}/me`)).status).toBe(401);
  });

  it("switching a vendor off ends their sign-ins for good, and cancels an unused code", async () => {
    const mine = await newVendor();
    const phone = await signInVendor(mine);
    const { code } = await giveCode(mine.id);
    const switchTo = async (isActive: boolean) => {
      const { revision } = (await manager.get(`/v1/vendors/${mine.id}`)).body as Vendor;
      expect((await manager.patch(`/v1/vendors/${mine.id}`, { isActive, expectedRevision: revision })).status).toBe(200);
    };
    await switchTo(false);
    await switchTo(true);
    expect((await phone.get(`${P}/me`)).status).toBe(401);
    expect((await send(phone, "post", "/auth/refresh")).status).toBe(401);
    expect((await new Client().post(`${P}/auth/setup/check`, { vendorCode: mine.vendorCode, code })).status).toBe(422);
    // Their password still works.
    expect((await new Client().post(`${P}/auth/login`, { vendorCode: mine.vendorCode, password: PASSWORD })).status).toBe(200);
  });

  it("a sign-in or refresh that runs beside a password reset doesn't outlive it", async () => {
    const mine = await newVendor();
    const phone = await signInVendor(mine);
    await asOperator(async (db) => {
      // What completing the setup does, held open while the others arrive.
      await db.query("BEGIN");
      await db.query("UPDATE app.vendor_accounts SET password_hash = 'replaced' WHERE vendor_id = $1", [mine.id]);
      await db.query("UPDATE app.vendor_sessions SET revoked_at = now() WHERE vendor_id = $1 AND revoked_at IS NULL", [mine.id]);
      const late = [new Client().post(`${P}/auth/login`, { vendorCode: mine.vendorCode, password: PASSWORD }), send(phone, "post", "/auth/refresh")];
      const settled = Promise.all(late);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await db.query("COMMIT");
      expect((await settled).map((r) => r.status)).toEqual([401, 401]);
    });
    const live = await query("SELECT id FROM app.vendor_sessions WHERE vendor_id = $1 AND revoked_at IS NULL", [mine.id]);
    expect(live).toEqual([]);
  });

  it("wrong passwords are recorded against the Vendor ID, so trying many IDs raises the alarm", async () => {
    const attacker = new Client();
    const other = new Client();
    for (let i = 1; i <= 5; i++) {
      await attacker.post(`${P}/auth/login`, { vendorCode: `vn 90000${i}`, password: "not the password" });
      await other.post("/v1/donor-portal/auth/login", { identifier: `DN-90000${i}`, password: "not the password" });
    }
    await flushSecurityEvents();
    for (const { ip } of [attacker, other]) {
      expect(await query("SELECT kind, details->>'accounts' AS accounts FROM app.security_anomalies WHERE subject = $1 AND kind = 'password_spraying'", [ip])).toEqual([{ kind: "password_spraying", accounts: "5" }]);
    }
  });

  it("is a separate kind of session: not staff, not a donor, and needs its own CSRF token", async () => {
    for (const url of ["/v1/projects", "/v1/vendors", "/v1/auth/me", "/v1/donor-portal/me", "/v1/project-uploads"]) expect((await signedIn.get(url)).status, url).toBe(401);
    expect((await manager.get(`${P}/projects`)).status).toBe(401);
    expect((await signedIn.post(`${P}/projects/${project.id}/families`, { headOfFamily: "No Token" }, { "Idempotency-Key": randomUUID() })).status).toBe(403);
    // The token itself, presented as a staff one.
    const forged = new Client();
    forged.cookies.set("__Host-hope_at", signedIn.cookies.get(COOKIE_VENDOR_ACCESS) as string);
    expect((await forged.get("/v1/projects")).status).toBe(401);
  });

  it("is managed only with vendors:manage", async () => {
    for (const client of [pm, finance, viewer]) {
      expect((await client.get(`/v1/vendors/${vendor.id}/portal-access`)).status).toBe(403);
      expect((await client.post(`/v1/vendors/${vendor.id}/portal-access/code`)).status).toBe(403);
      expect((await client.delete(`/v1/vendors/${vendor.id}/portal-access`)).status).toBe(403);
    }
  });
});

describe("a vendor's projects", () => {
  it("are only the ones given to them, without money, donors or anything others added", async () => {
    const other = await newVendor("Other Vendor");
    const theirs = await newProject(other.id);
    const nobodys = await newProject();
    const list = (await signedIn.get(`${P}/projects`)).body as { data: VendorProject[] };
    expect(list.data.map((p) => p.id)).toEqual([project.id]);
    for (const id of [theirs.id, nobodys.id]) {
      expect((await signedIn.get(`${P}/projects/${id}`)).status).toBe(404);
      expect((await send(signedIn, "post", `/projects/${id}/uploads/presign`, { mimeType: "image/jpeg", bytes: 10, stage: "before" })).status).toBe(404);
      expect((await send(signedIn, "post", `/projects/${id}/families`, { headOfFamily: "Someone" }, { "Idempotency-Key": randomUUID() })).status).toBe(404);
    }
    await pm.post(`/v1/projects/${project.id}/beneficiaries`, { headOfFamily: "Added By Staff" });
    const body = await detail();
    expect(Object.keys(body).sort()).toEqual(
      ["canSend", "completionDate", "deploymentArea", "families", "id", "media", "projectCode", "projectType", "startDate", "status", "statusLabel", "title", "uploads"].sort(),
    );
    expect(JSON.stringify(body)).not.toContain("Added By Staff");
  });

  it("take nothing more once cancelled", async () => {
    const mine = await newVendor();
    const cancelled = await newProject(mine.id);
    const client = await signInVendor(mine);
    await asOperator((db) => db.query("UPDATE app.projects SET status = 'cancelled' WHERE id = $1", [cancelled.id]));
    expect(await detail(client, cancelled.id)).toMatchObject({ canSend: false });
    const res = await send(client, "post", `/projects/${cancelled.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: 10, stage: "after" });
    expect([res.status, slug(res)]).toEqual([409, "project-closed"]);
  });
});

describe("photos and videos wait for Manager Operations", () => {
  it("a vendor's photo is seen by nobody else until it is approved, then by everyone", async () => {
    const sent = await upload(signedIn, project.id, await jpeg(), { caption: "Before digging" });
    expect(sent.status).toBe("processing");
    expect((await detail()).media[0]).toMatchObject({ id: sent.id, status: "pending", stage: "before", caption: "Before digging", widthPx: 900 });
    // Metadata (where it was taken) is gone, and so is the original.
    for (const [key, object] of objects) if (key.includes(sent.id)) expect([key.startsWith("projects/"), object.body.includes("PRIVATE-EXIF-MARKER")]).toEqual([true, false]);

    for (const client of [pm, finance, viewer]) {
      expect(await photos(client)).toEqual([]);
      expect((await client.get("/v1/project-uploads")).status).toBe(403);
      expect((await client.post("/v1/project-uploads/approve", { items: [{ id: sent.id }] })).status).toBe(403);
      expect((await client.post("/v1/project-uploads/reject", { ids: [sent.id], note: "Not allowed" })).status).toBe(403);
    }
    expect(((await pm.get(`/v1/projects/${project.id}/uploads`)).body as { data: unknown[] }).data).toEqual([]);

    const [item] = await waiting();
    expect(item).toMatchObject({ id: sent.id, projectCode: project.projectCode, vendor: { vendorCode: vendor.vendorCode }, uploadedByName: null, fitsWhatsapp: true });
    const approved = await manager.post("/v1/project-uploads/approve", { items: [{ id: sent.id, stage: "during", caption: "Digging" }] });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data[0]).toMatchObject({ status: "approved", decidedByName: "Test admin" });
    for (const client of [pm, finance, viewer]) expect(await photos(client)).toMatchObject([{ id: sent.id, stage: "during", caption: "Digging" }]);
    expect((await detail()).media[0]).toMatchObject({ status: "approved", stage: "during" });
    expect((await send(signedIn, "delete", `/uploads/${sent.id}`)).status).toBe(409);
    expect((await manager.post("/v1/project-uploads/approve", { items: [{ id: sent.id }] })).status).toBe(409);
  });

  it("rejecting tells the vendor why and shows it to nobody else", async () => {
    const sent = await upload(signedIn, project.id, await jpeg());
    expect((await manager.post("/v1/project-uploads/reject", { ids: [sent.id], note: "" })).status).toBe(422);
    expect((await manager.post("/v1/project-uploads/reject", { ids: [sent.id], note: "Too dark, take it again" })).status).toBe(200);
    expect((await detail()).media.find((m) => m.id === sent.id)).toMatchObject({ status: "rejected", decisionNote: "Too dark, take it again" });
    expect((await photos(viewer)).some((p) => p.id === sent.id)).toBe(false);

    // Deleted with its files after 90 days.
    await asOperator((db) => db.query("UPDATE app.project_uploads SET decided_at = now() - interval '91 days' WHERE id = $1", [sent.id]));
    expect(await purgeUploads()).toEqual({ deleted: 1 });
    expect([...objects.keys()].some((k) => k.includes(sent.id))).toBe(false);
  });

  it("decides on a group all together or not at all", async () => {
    const a = await upload(signedIn, project.id, await jpeg());
    const b = await upload(signedIn, project.id, await jpeg());
    await manager.post("/v1/project-uploads/reject", { ids: [b.id], note: "Not this one" });
    expect((await manager.post("/v1/project-uploads/approve", { items: [{ id: a.id }, { id: b.id }] })).status).toBe(409);
    expect((await photos(pm)).some((p) => p.id === a.id)).toBe(false);
    expect((await send(signedIn, "delete", `/uploads/${a.id}`)).status).toBe(204);
    expect([...objects.keys()].some((k) => k.includes(a.id))).toBe(false);
  });

  it("an iPhone video is converted, and reaches staff and donors after approval", async () => {
    const sent = await upload(signedIn, project.id, MOV, { mimeType: "video/quicktime", stage: "after" });
    expect((await detail()).media[0]).toMatchObject({ kind: "video", status: "pending", mimeType: "video/mp4", durationSeconds: 42, thumbUrl: expect.stringContaining("poster.webp") });
    expect(await videosOf(pm)).toEqual([]);
    await manager.post("/v1/project-uploads/approve", { items: [{ id: sent.id }] });
    expect(await videosOf(viewer)).toMatchObject([{ id: sent.id, stage: "after", durationSeconds: 42, fitsWhatsapp: true }]);
    // Photos and the completion report read another list: a video never counts as an "after" photo.
    expect((await photos(viewer)).some((p) => p.id === sent.id)).toBe(false);

    expect((await pm.patch(`/v1/projects/${project.id}/videos/${sent.id}`, { caption: "Running" })).body).toMatchObject({ caption: "Running" });
    expect((await pm.delete(`/v1/projects/${project.id}/videos/${sent.id}`)).status).toBe(403);
    expect((await manager.delete(`/v1/projects/${project.id}/videos/${sent.id}`)).status).toBe(204);
    expect([...objects.keys()].some((k) => k.includes(sent.id))).toBe(false);
    expect((await detail()).media.some((m) => m.id === sent.id)).toBe(false);
  });

  it("refuses files that aren't what they say, with a reason the vendor can read", async () => {
    const text = await upload(signedIn, project.id, Buffer.from("just some text here"));
    const notVideo = await upload(signedIn, project.id, Buffer.from("#EXTM3U\nhttp://example.test/x.ts"), { mimeType: "video/mp4" });
    const media = (await detail()).media;
    expect(media.find((m) => m.id === text.id)).toMatchObject({ status: "failed", failure: expect.stringContaining("not a JPEG") });
    expect(media.find((m) => m.id === notVideo.id)).toMatchObject({ status: "failed", failure: expect.stringContaining("not an MP4") });
    expect((await waiting()).some((w) => w.id === text.id || w.id === notVideo.id)).toBe(false);
    for (const [mimeType, bytes] of [["application/pdf", 10], ["image/jpeg", 11 * 1024 * 1024], ["video/mp4", 301 * 1024 * 1024]] as const)
      expect((await send(signedIn, "post", `/projects/${project.id}/uploads/presign`, { mimeType, bytes, stage: "before" })).status, mimeType).toBe(422);
  });

  it("nobody can report someone else's upload as theirs, and sending it twice makes one", async () => {
    const presigned = await send(signedIn, "post", `/projects/${project.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: 10, stage: "before" });
    const { key } = presigned.body as ImagePresigned;
    await storage.put(key, await jpeg(), "image/jpeg");
    for (const client of [pm, manager]) expect((await client.post(`/v1/projects/${project.id}/uploads`, { key })).status).toBe(422);
    const twice = await Promise.all([1, 2].map(() => send(signedIn, "post", `/projects/${project.id}/uploads`, { key })));
    expect(twice.map((r) => r.status)).toEqual([201, 201]);
    await drainJobs();
    expect((await waiting()).filter((w) => w.id === twice[0]?.body.id)).toHaveLength(1);
  });

  it("an upload withdrawn while it is prepared leaves nothing behind", async () => {
    const stored = () => [...objects.keys()].filter((k) => k.startsWith(`projects/${project.id}/`));
    const before = stored();
    const release = holdJobs();
    const presigned = (await send(signedIn, "post", `/projects/${project.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: 10, stage: "before" })).body as ImagePresigned;
    await storage.put(presigned.key, await jpeg(), "image/jpeg");
    const { id } = (await send(signedIn, "post", `/projects/${project.id}/uploads`, { key: presigned.key })).body as UploadInReview;
    expect((await send(signedIn, "delete", `/uploads/${id}`)).status).toBe(204);
    release();
    await drainJobs();
    expect([...objects.keys()].some((k) => k === presigned.key)).toBe(false);
    expect(stored()).toEqual(before);
  });

  it("a file swapped after the review never goes out under the reviewed one's id", async () => {
    const file = await jpeg();
    const { key } = (await send(signedIn, "post", `/projects/${project.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "after" })).body as ImagePresigned;
    const report = async () => ((await send(signedIn, "post", `/projects/${project.id}/uploads`, { key })).body as UploadInReview).id;
    await storage.put(key, file, "image/jpeg");
    const seen = await report();
    await drainJobs();
    // The link still works: another picture goes to the same address, the first is taken back and sent again.
    await storage.put(key, await jpeg("red"), "image/jpeg");
    expect((await send(signedIn, "delete", `/uploads/${seen}`)).status).toBe(204);
    const swapped = await report();
    await drainJobs();
    expect(swapped).not.toBe(seen);
    // The reviewer still has the first one on the screen.
    expect((await manager.post("/v1/project-uploads/approve", { items: [{ id: seen }] })).status).toBe(404);
    expect((await photos(viewer)).some((x) => x.id === seen || x.id === swapped)).toBe(false);
  });

  it("an upload's id can't be chosen, so nobody reaches someone else's through it", async () => {
    const file = await jpeg();
    const theirs = await upload(signedIn, project.id, file, { caption: "Private until approved" });
    const { key } = (await pm.post(`/v1/projects/${project.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "after" })).body as ImagePresigned;
    const res = await pm.post(`/v1/projects/${project.id}/uploads`, { key: key.slice(0, -36) + theirs.id });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "processing", caption: null, url: null });
    expect(res.body.id).not.toBe(theirs.id);
    await drainJobs();
    expect((await waiting()).find((w) => w.id === theirs.id)).toMatchObject({ status: "pending", caption: "Private until approved" });
  });

  it("a second run of the same upload can't change the files a reviewer sees", async () => {
    const mine = await newProject(vendor.id);
    const file = await jpeg();
    const { key } = (await send(signedIn, "post", `/projects/${mine.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "after" })).body as ImagePresigned;
    await storage.put(key, file, "image/jpeg");
    const release = holdJobs();
    const { id } = (await send(signedIn, "post", `/projects/${mine.id}/uploads`, { key })).body as UploadInReview;
    const job = { target: "project" as const, uploadId: id, key };
    const runs = Promise.allSettled([processUpload(job), processUpload(job), processUpload(job)]);
    const results = await runs;
    release();
    await drainJobs();
    expect(results.some((r) => r.status === "fulfilled" && r.value.accepted)).toBe(true);
    const [row] = await query<{ storage_key: string }>("SELECT storage_key FROM app.project_uploads WHERE id = $1", [id]);
    const folder = row?.storage_key.slice(0, row.storage_key.lastIndexOf("/"));
    const stored = [...objects.keys()].filter((k) => k.startsWith(`projects/${mine.id}/`));
    // One run's three sizes, and nothing left of the others.
    expect(stored).toHaveLength(3);
    expect(stored.every((k) => k.startsWith(`${folder}/`))).toBe(true);
  });

  it("one vendor can't fill the disk, the video queue or the reviewers' list", async () => {
    const mine = await newVendor();
    const client = await signInVendor(mine);
    const { id } = await newProject(mine.id);
    const presign = (mimeType: string, bytes: number) => send(client, "post", `/projects/${id}/uploads/presign`, { mimeType, bytes, stage: "before" });
    const insert = (n: number, kind: string) =>
      asOperator((db) => db.query("INSERT INTO app.project_uploads (id, project_id, vendor_id, stage, kind) SELECT gen_random_uuid(), $1, $2, 'before', $3 FROM generate_series(1, $4)", [id, mine.id, kind, n]));

    await insert(20, "video");
    const busy = await presign("video/mp4", 1000);
    expect(busy.status, JSON.stringify(busy.body)).toBe(422);
    expect(busy.body.errors[0].message).toContain("being prepared");
    expect((await presign("image/jpeg", 1000)).status).toBe(201);
    await insert(480, "image");
    expect((await presign("image/jpeg", 1000)).status).toBe(422);
    const madeUp = `quarantine/project-uploads/${id}/v-${mine.id}/before/image/${randomUUID()}`;
    expect((await send(client, "post", `/projects/${id}/uploads`, { key: madeUp })).status).toBe(422);
    await asOperator((db) => db.query("DELETE FROM app.project_uploads WHERE vendor_id = $1", [mine.id]));

    // 5 GB a day, whether or not the files are ever used.
    const big = [];
    for (let i = 0; i < 16; i++) big.push((await presign("video/mp4", 300 * 1024 * 1024)).status);
    expect(big.slice(0, 15).every((x) => x === 201)).toBe(true);
    expect(big[15]).toBe(429);

    await asOperator((db) => db.query("INSERT INTO app.family_submissions (project_id, vendor_id, idempotency_key, head_of_family) SELECT $1, $2, gen_random_uuid(), 'Family' FROM generate_series(1, 500)", [id, mine.id]));
    expect((await send(client, "post", `/projects/${id}/families`, { headOfFamily: "One Too Many" }, { "Idempotency-Key": randomUUID() })).status).toBe(422);
  });

  it("staff uploads wait too, except those of someone who may approve", async () => {
    const mine = await newProject();
    const staffUpload = async (client: Client) => {
      const file = await jpeg();
      const { key } = (await client.post(`/v1/projects/${mine.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "after" })).body as ImagePresigned;
      await storage.put(key, file, "image/jpeg");
      const res = await client.post(`/v1/projects/${mine.id}/uploads`, { key });
      await drainJobs();
      return (res.body as UploadInReview).id;
    };
    const pending = await staffUpload(pm);
    expect(await photos(otherPm, mine.id)).toEqual([]);
    expect(((await pm.get(`/v1/projects/${mine.id}/uploads`)).body as { data: UploadInReview[] }).data).toMatchObject([{ id: pending, status: "pending" }]);
    expect(((await otherPm.get(`/v1/projects/${mine.id}/uploads`)).body as { data: unknown[] }).data).toEqual([]);
    expect((await otherPm.delete(`/v1/project-uploads/${pending}`)).status).toBe(404);
    expect((await waiting(mine.id))[0]).toMatchObject({ vendor: null, uploadedByName: "Test project_manager" });

    const direct = await staffUpload(manager);
    expect(await photos(viewer, mine.id)).toMatchObject([{ id: direct }]);
  });

  it("a photo queued by the version before this one waits for review too", async () => {
    const [user] = await query<{ id: string }>("SELECT uploaded_by AS id FROM project_uploads WHERE uploaded_by IS NOT NULL LIMIT 1");
    const mine = await newProject();
    const imageId = randomUUID();
    const key = `quarantine/${mine.id}/after/${imageId}`;
    await storage.put(key, await jpeg(), "image/jpeg");
    const old = { key, projectId: mine.id, stage: "after", imageId, caption: "Old", actorId: user?.id };
    for (let i = 0; i < 2; i++) {
      await enqueue("images", old, { ownerId: null });
      await drainJobs();
    }
    expect(await photos(viewer, mine.id)).toEqual([]);
    expect(await waiting(mine.id)).toMatchObject([{ id: imageId, status: "pending", stage: "after", caption: "Old" }]);
  });

  it("an Assistant Manager reviews as well", async () => {
    const { client, user } = await clientFor("project_manager");
    expect((await manager.patch(`/v1/admin/users/${user.id}`, { assistantManager: true })).status).toBe(200);
    expect((await client.get("/v1/project-uploads")).status).toBe(401);
    assistant = await (await import("../helpers")).signIn(user);
    const sent = await upload(signedIn, project.id, await jpeg());
    expect((await assistant.post("/v1/project-uploads/approve", { items: [{ id: sent.id }] })).status).toBe(200);
  });

  it("rings the reviewers' bell once for a series, and nobody else's", async () => {
    const mine = await newVendor();
    const series = await newProject(mine.id);
    const client = await signInVendor(mine);
    for (let i = 0; i < 3; i++) await upload(client, series.id, await jpeg());
    const bell = async (of: Client) =>
      ((await of.get("/v1/notifications?limit=50")).body.data as { kind: string; href: string; subject: string }[]).filter((n) => n.href === `/media-review?project=${series.id}`);
    expect(await bell(manager)).toMatchObject([{ kind: "media_submitted", subject: "Water pump" }]);
    expect(await bell(pm)).toEqual([]);
  });
});

describe("families a vendor adds", () => {
  const add = (body: Record<string, unknown>, key = randomUUID()) => send(signedIn, "post", `/projects/${project.id}/families`, body, { "Idempotency-Key": key });
  const served = async () => ((await viewer.get(`/v1/projects/${project.id}`)).body as ProjectDetail).familiesServed;

  it("count for the project only once approved, and are stored encrypted", async () => {
    const before = await served();
    const key = randomUUID();
    const family = { headOfFamily: "Rashida Bibi", familyCount: 3, peopleCount: 17, contact: "0301 5550001", notes: "Near the school" };
    const first = await add(family, key);
    expect([first.status, (await add(family, key)).status]).toEqual([201, 200]);
    const { id } = first.body as FamilyInReview;
    expect((await detail()).families).toMatchObject([{ id, status: "pending", contact: "0301 5550001" }]);
    expect(await served()).toBe(before);
    for (const client of [pm, finance, viewer]) {
      expect((await client.get("/v1/family-submissions")).status).toBe(403);
      expect((await client.post(`/v1/family-submissions/${id}/approve`)).status).toBe(403);
    }
    const [stored] = await query<{ raw: string }>("SELECT encode(contact_enc, 'escape') AS raw FROM family_submissions WHERE id = $1", [id]);
    expect(stored?.raw).not.toContain("5550001");

    const list = (await manager.get(`/v1/family-submissions?projectId=${project.id}`)).body as Paginated<FamilySubmission>;
    expect(list.data).toMatchObject([{ id, headOfFamily: "Rashida Bibi", vendor: { vendorCode: vendor.vendorCode } }]);
    expect((await manager.post(`/v1/family-submissions/${id}/approve`)).body).toMatchObject({ status: "approved" });
    expect((await manager.post(`/v1/family-submissions/${id}/approve`)).status).toBe(409);
    expect(await served()).toBe(before + 3);
    const { data } = (await pm.get(`/v1/projects/${project.id}/beneficiaries`)).body as { data: { id: string; headOfFamily: string; contact: string }[] };
    const beneficiary = data.find((b) => b.headOfFamily === "Rashida Bibi");
    expect(beneficiary).toMatchObject({ contact: "0301 5550001", peopleCount: 17 });
    // Removing the beneficiary removes the vendor's copy of the same personal data.
    expect((await manager.delete(`/v1/projects/${project.id}/beneficiaries/${beneficiary?.id}`)).status).toBe(204);
    expect((await detail()).families).toEqual([]);
    const entries = await query<{ d: string }>("SELECT COALESCE(new_data::text, '') AS d FROM audit_log WHERE record_id = $1", [id]);
    expect(entries.length).toBeGreaterThan(1);
    expect(JSON.stringify(entries)).not.toContain("Rashida");
  });

  it("can be refused with a reason, or taken back while they wait", async () => {
    const a = (await add({ headOfFamily: "Family A" })).body as FamilyInReview;
    const b = (await add({ headOfFamily: "Family B" })).body as FamilyInReview;
    expect((await add({ familyCount: 2 })).status).toBe(422);
    expect((await manager.post(`/v1/family-submissions/${a.id}/reject`, { note: "Not in this village" })).body).toMatchObject({ status: "rejected" });
    expect((await send(signedIn, "delete", `/families/${a.id}`)).status).toBe(409);
    expect((await send(signedIn, "delete", `/families/${b.id}`)).status).toBe(204);
    expect((await detail()).families).toMatchObject([{ id: a.id, decisionNote: "Not in this village" }]);
    await asOperator((db) => db.query("UPDATE app.family_submissions SET decided_at = now() - interval '91 days' WHERE id = $1", [a.id]));
    expect(await purgeFamilies()).toEqual({ deleted: 1 });
  });
});

describe("a donor whose donation pays for the project", () => {
  it("sees approved photos and videos, never those that wait", async () => {
    const mine = await newVendor();
    const funded = await newProject(mine.id);
    await fundProject(finance, funded.id);
    const client = await signInVendor(mine);
    const photo = await upload(client, funded.id, await jpeg());
    const video = await upload(client, funded.id, MOV, { mimeType: "video/quicktime" });
    const [row] = await query<{ donor_id: string }>("SELECT d.donor_id FROM donations d JOIN donation_allocations a ON a.donation_id = d.id WHERE a.project_id = $1", [funded.id]);
    const { listDonations } = await import("../../src/modules/donor-portal/content");
    const count = async () => (await listDonations(row?.donor_id as string)).data[0]?.mediaCount;
    expect(await count()).toBe(0);
    await manager.post("/v1/project-uploads/approve", { items: [{ id: photo.id }, { id: video.id }] });
    expect(await count()).toBe(2);
  });
});
