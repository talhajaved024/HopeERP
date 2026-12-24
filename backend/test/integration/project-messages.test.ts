/** A project's photos, videos and completion report to its donors on WhatsApp (migration 0068). */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { ProjectMessage, ProjectMessageCreateInput, ProjectMessageDetail, ProjectWhatsapp } from "@hope/shared";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { HttpProblem } from "../../src/lib/problem";
import { setStorage } from "../../src/lib/storage";
import { setWhatsappSender, type WhatsappMessage, type WhatsappSender } from "../../src/lib/whatsapp";
import { drainJobs, holdJobs } from "../../src/jobs/queue";
import { sendWaiting, setSendGap } from "../../src/modules/project-messages/sender";
import { asOperator, Client, clientFor, memoryStorage, query, slug, uniquePhone } from "../helpers";

const { storage, objects } = memoryStorage();
const NUMBERS = [
  { id: "Hope_club_ads", name: "Hope club ads", isDefault: true, ready: true, peopleRemaining: 100, resetAt: null },
  { id: "HOPE_OPERATIONS", name: "HOPE OPERATIONS", isDefault: false, ready: true, peopleRemaining: 100, resetAt: null },
];
const sent: WhatsappMessage[] = [];
/** What the stand-in service answers, one entry per request; then "sent". */
let answers: (HttpProblem | "partial")[] = [];
const service: WhatsappSender = {
  async send(message) {
    sent.push(message);
    const answer = answers.shift();
    if (answer instanceof HttpProblem) throw answer;
    return { id: `w-${sent.length}`, status: answer ?? "sent", replayed: false };
  },
  numbers: async () => NUMBERS,
};
const problem = (name: string, status = 503, headers?: Record<string, string>) => new HttpProblem({ status, slug: `whatsapp-${name}`, title: name, headers });

let manager: Client;
let pm: Client;
let otherPm: Client;
let finance: Client;
let viewer: Client;

beforeAll(async () => {
  setStorage(storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  setSendGap(0);
  ({ client: manager } = await clientFor("admin"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: otherPm } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  ({ client: viewer } = await clientFor("viewer"));
});
beforeEach(async () => {
  await asOperator((db) => db.query("UPDATE app.project_message_recipients SET status = 'cancelled' WHERE status IN ('waiting', 'sending')"));
  setWhatsappSender(service);
  sent.length = 0;
  answers = [];
});

const newProject = async () => (await pm.post("/v1/projects", { title: "Solar school", projectType: "Solar" })).body as { id: string; projectCode: string };
/** A donor added by `by`, with a donation allocated to the project. */
async function donorFor(projectId: string, by: Client, name: string, phone = uniquePhone()): Promise<{ id: string; digits: string }> {
  const donor = await by.post("/v1/donors", { fullName: name, phone });
  expect(donor.status, JSON.stringify(donor.body)).toBe(201);
  const donation = await by.post("/v1/donations", { donorId: donor.body.id, donationDate: "2026-09-01", amount: "1000" }, { "Idempotency-Key": randomUUID() });
  const allocated = await by.post("/v1/allocations", { donationId: donation.body.id, projectId, amount: "1000" });
  expect(allocated.status, JSON.stringify(allocated.body)).toBe(201);
  return { id: donor.body.id as string, digits: phone.replace(/\D/g, "").replace(/^0/, "92") };
}
/** An approved photo (uploaded by someone who may review), or an approved video as the worker leaves it. */
async function photo(projectId: string, stage: string, caption?: string): Promise<string> {
  const file = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "teal" } }).jpeg().toBuffer();
  const { key } = (await manager.post(`/v1/projects/${projectId}/uploads/presign`, { mimeType: "image/jpeg", bytes: file.length, stage })).body as { key: string };
  await storage.put(key, file, "image/jpeg");
  const res = await manager.post(`/v1/projects/${projectId}/uploads`, { key, caption });
  await drainJobs();
  return res.body.id as string;
}
async function video(projectId: string, bytes: number): Promise<string> {
  const id = randomUUID();
  objects.set(`projects/${projectId}/${id}/video.mp4`, { body: Buffer.from("mp4"), contentType: "video/mp4" });
  await query("INSERT INTO project_videos (id, project_id, stage, storage_key, poster_key, bytes, duration_seconds) VALUES ($1, $2, 'after', $3, $4, $5, 30)", [
    id, projectId, `projects/${projectId}/${id}/video.mp4`, `projects/${projectId}/${id}/poster.webp`, bytes,
  ]);
  return id;
}
const preview = async (client: Client, id: string) => (await client.get(`/v1/projects/${id}/whatsapp`)).body as ProjectWhatsapp;
const post = (client: Client, id: string, body: ProjectMessageCreateInput, key = randomUUID()) => client.post(`/v1/projects/${id}/whatsapp`, body, { "Idempotency-Key": key });
const read = async (id: string, client = manager) => (await client.get(`/v1/project-messages/${id}`)).body as ProjectMessageDetail;
const retryNow = async () => {
  await asOperator((db) => db.query("UPDATE app.project_message_recipients SET next_attempt_at = now() WHERE status = 'waiting'"));
  await sendWaiting();
};

describe("sending a project's photos and videos", () => {
  it("goes to each chosen donor from the chosen number, each file marked Before, During or After", async () => {
    const project = await newProject();
    const ahmed = await donorFor(project.id, finance, "Ahmed Khan");
    const sara = await donorFor(project.id, pm, "Sara Ali");
    const files = [await photo(project.id, "before", "Old roof"), await photo(project.id, "after"), await video(project.id, 5_000_000)];
    const key = randomUUID();
    const body = { kind: "media" as const, mediaIds: files, donorIds: [ahmed.id, sara.id], from: "HOPE_OPERATIONS", text: "Dear {name}, news from the school." };
    const created = await post(manager, project.id, body, key);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await drainJobs();

    expect(sent.map((s) => [s.to, s.from])).toEqual(expect.arrayContaining([[ahmed.digits, "HOPE_OPERATIONS"], [sara.digits, "HOPE_OPERATIONS"]]));
    const toAhmed = sent.find((s) => s.to === ahmed.digits);
    expect(toAhmed?.text).toBe("Dear Ahmed Khan, news from the school.\n\nBefore: Old roof");
    expect(toAhmed?.attachments.map((a) => [a.mimetype, "caption" in a ? a.caption : undefined])).toEqual([["image/jpeg", undefined], ["image/jpeg", "After"], ["video/mp4", "After"]]);
    expect(await sharp(toAhmed?.attachments[0]?.data).metadata()).toMatchObject({ format: "jpeg", width: 1600 });
    expect(new Set(sent.map((s) => s.idempotencyKey)).size).toBe(2);

    // The window sent twice makes one message; its key can't be used for something else.
    expect((await post(manager, project.id, body, key)).status).toBe(200);
    expect(slug(await post(pm, project.id, { ...body, donorIds: [sara.id] }, key))).toBe("idempotency-key-reused");
    await drainJobs();
    expect(sent).toHaveLength(2);

    expect(await read(created.body.id)).toMatchObject({ active: false, canCancel: false, counts: { sent: 2, waiting: 0 }, createdByName: "Test admin", files: [{ stage: "before" }, { stage: "after" }, { kind: "video" }] });
    const again = await preview(manager, project.id);
    expect(again.donors[0]).toMatchObject({ receivedMediaIds: expect.arrayContaining(files), receivedReport: false, lastSentAt: expect.any(String) });
    const [entry] = await query<{ d: string }>("SELECT new_data::text AS d FROM audit_log WHERE record_id = $1 AND action = 'PROJECT_MESSAGE_CREATED'", [created.body.id]);
    expect(entry?.d).toContain("HOPE_OPERATIONS");
    expect(entry?.d).not.toContain(ahmed.digits);
  });

  it("managers reach every donor of the project; a project manager only donors a project manager added", async () => {
    const project = await newProject();
    const theirs = await donorFor(project.id, finance, "Finance Donor");
    const mine = await donorFor(project.id, pm, "PM Donor");
    await donorFor((await newProject()).id, pm, "Another Project's Donor");
    const mediaIds = [await photo(project.id, "after")];
    expect((await preview(manager, project.id)).donors.map((d) => d.fullName)).toEqual(["Finance Donor", "PM Donor"]);
    for (const client of [pm, otherPm]) {
      const seen = await preview(client, project.id);
      expect([seen.donors.map((d) => d.donorId), seen.otherDonors]).toEqual([[mine.id], 1]);
      expect(seen.donors[0]?.phone).toContain("•••");
    }
    expect((await post(otherPm, project.id, { kind: "media", mediaIds, donorIds: [mine.id, theirs.id], from: "Hope_club_ads" })).status).toBe(422);
    expect((await post(otherPm, project.id, { kind: "media", mediaIds, donorIds: [mine.id], from: "Hope_club_ads" })).status).toBe(201);
    for (const client of [finance, viewer]) {
      expect((await client.get(`/v1/projects/${project.id}/whatsapp`)).status).toBe(403);
      expect((await post(client, project.id, { kind: "media", mediaIds, donorIds: [theirs.id], from: "Hope_club_ads" })).status).toBe(403);
      expect((await client.get(`/v1/projects/${project.id}/whatsapp/messages`)).status).toBe(403);
    }
    await drainJobs();
    expect(sent.map((s) => s.to)).toEqual([mine.digits]);
  });

  it("refuses files that aren't approved, belong elsewhere or are too large; unknown numbers; donors without a phone", async () => {
    const project = await newProject();
    const donor = await donorFor(project.id, finance, "Donor");
    const silent = await donorFor(project.id, finance, "No Phone");
    // Only records from before a phone number was required.
    await asOperator((db) => db.query("UPDATE app.donors SET phone_enc = NULL, phone_hash = NULL WHERE id = $1", [silent.id]));
    const elsewhere = await photo((await newProject()).id, "after");
    const [ok, big, ...videos] = [await photo(project.id, "after"), await video(project.id, 16_500_000), await video(project.id, 15_900_000), await video(project.id, 15_900_000), await video(project.id, 15_900_000)] as [string, string, ...string[]];
    const file = await sharp({ create: { width: 60, height: 40, channels: 3, background: "red" } }).jpeg().toBuffer();
    const { key } = (await pm.post(`/v1/projects/${project.id}/uploads/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "after" })).body as { key: string };
    await storage.put(key, file, "image/jpeg");
    const waiting = (await pm.post(`/v1/projects/${project.id}/uploads`, { key })).body.id as string;
    await drainJobs();
    const base = { kind: "media" as const, donorIds: [donor.id], from: "Hope_club_ads" };
    for (const mediaIds of [[waiting], [elsewhere], [big], videos, [], [ok, ok]]) expect((await post(manager, project.id, { ...base, mediaIds })).status, JSON.stringify(mediaIds)).toBe(422);
    expect((await preview(manager, project.id)).donors.find((d) => d.donorId === silent.id)).toMatchObject({ phone: null, blocker: "no-phone" });
    expect((await post(manager, project.id, { ...base, mediaIds: [ok], donorIds: [silent.id] })).status).toBe(422);
    expect((await post(manager, project.id, { ...base, mediaIds: [ok], from: "SOMEONE_ELSE" })).status).toBe(422);
    setWhatsappSender(null);
    expect(await preview(manager, project.id)).toMatchObject({ configured: false, numbers: null });
    expect(slug(await post(manager, project.id, { ...base, mediaIds: [ok] }))).toBe("whatsapp-not-configured");
    expect(sent).toEqual([]);
  });
});

describe("when a message can't go out at once", () => {
  async function ready(count = 1) {
    const project = await newProject();
    const donorIds: string[] = [];
    for (let i = 0; i < count; i++) donorIds.push((await donorFor(project.id, finance, `Donor ${i}`)).id);
    const mediaIds = [await photo(project.id, "after")];
    const make = async () => {
      const res = await post(manager, project.id, { kind: "media", mediaIds, donorIds, from: "Hope_club_ads" });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await drainJobs();
      return res.body as ProjectMessage;
    };
    return { project, mediaIds, donorIds, make };
  }

  it("waits for the limit and goes out later, with the same key", async () => {
    const { make } = await ready();
    answers = [problem("limit", 429, { "Retry-After": "7200" })];
    const { id } = await make();
    const after = await read(id);
    expect(after).toMatchObject({ active: true, canCancel: true, recipients: [{ status: "waiting", detail: expect.stringContaining("limit") }] });
    expect(new Date(after.recipients[0]?.nextAttemptAt as string).getTime()).toBeGreaterThan(Date.now() + 7_000_000);
    await sendWaiting();
    expect(sent).toHaveLength(1);
    await retryNow();
    expect((await read(id)).recipients[0]).toMatchObject({ status: "sent", detail: null, nextAttemptAt: null });
    expect(sent[0]?.idempotencyKey).toBe(sent[1]?.idempotencyKey);
  });

  it("a disconnected number rests; the club's other number goes on", async () => {
    const { make, project, mediaIds, donorIds } = await ready(2);
    const release = holdJobs();
    const first = (await post(manager, project.id, { kind: "media", mediaIds, donorIds, from: "Hope_club_ads" })).body as ProjectMessage;
    const second = (await post(manager, project.id, { kind: "media", mediaIds, donorIds, from: "HOPE_OPERATIONS" })).body as ProjectMessage;
    answers = [problem("not-connected")];
    release();
    await drainJobs();
    expect((await read(first.id)).counts).toMatchObject({ waiting: 2, sent: 0 });
    expect((await read(second.id)).counts).toMatchObject({ sent: 2 });
    expect(sent).toHaveLength(3);
    expect(make).toBeTypeOf("function");
  });

  it("after a refused key nothing is tried for a while, whoever it is for", async () => {
    const { make } = await ready(3);
    answers = [problem("not-configured")];
    const { id } = await make();
    await sendWaiting();
    expect(sent).toHaveLength(1);
    expect((await read(id)).counts.waiting).toBe(3);
  });

  it("asks again after no answer, and in the end says it isn't sure", async () => {
    const { make } = await ready();
    answers = Array.from({ length: 9 }, () => problem("timeout", 504));
    const { id } = await make();
    for (let i = 0; i < 6; i++) await retryNow();
    expect(sent).toHaveLength(5);
    expect(new Set(sent.map((s) => s.idempotencyKey)).size).toBe(1);
    expect((await read(id)).recipients[0]?.status).toBe("unconfirmed");
  });

  it("never sends again what failed, arrived in part, or may have arrived", async () => {
    const { make } = await ready(3);
    answers = [problem("rejected", 422), "partial", problem("unconfirmed", 502)];
    const { id } = await make();
    await retryNow();
    expect(sent).toHaveLength(3);
    expect((await read(id)).counts).toMatchObject({ failed: 1, partial: 1, unconfirmed: 1, waiting: 0 });
  });

  it("goes on after the worker stopped in the middle of a send", async () => {
    const { make } = await ready();
    answers = [problem("limit", 429)];
    const { id } = await make();
    await asOperator((db) => db.query("UPDATE app.project_message_recipients SET status = 'sending', updated_at = now() - interval '5 minutes' WHERE message_id = $1", [id]));
    await sendWaiting();
    expect(sent).toHaveLength(1);
    await asOperator((db) => db.query("UPDATE app.project_message_recipients SET updated_at = now() - interval '16 minutes' WHERE message_id = $1", [id]));
    await sendWaiting();
    expect((await read(id)).recipients[0]?.status).toBe("sent");
  });

  it("can be stopped by the sender or a manager; gives up after a week", async () => {
    const project = await newProject();
    const donor = await donorFor(project.id, pm, "PM Donor");
    const mediaIds = [await photo(project.id, "after")];
    answers = [problem("limit", 429), problem("limit", 429)];
    const make = async (by: Client) => {
      const { id } = (await post(by, project.id, { kind: "media", mediaIds, donorIds: [donor.id], from: "Hope_club_ads" })).body as ProjectMessage;
      await drainJobs();
      return id;
    };
    const fromManager = await make(manager);
    expect(await read(fromManager, pm)).toMatchObject({ canCancel: false });
    expect((await pm.post(`/v1/project-messages/${fromManager}/cancel`)).status).toBe(409);
    expect((await manager.post(`/v1/project-messages/${fromManager}/cancel`)).body).toMatchObject({ active: false, counts: { cancelled: 1 } });

    const old = await make(pm);
    await asOperator((db) => db.query("UPDATE app.project_messages SET created_at = now() - interval '8 days' WHERE id = $1", [old]));
    await retryNow();
    expect((await read(old)).recipients[0]).toMatchObject({ status: "failed", detail: "It could not be sent within 7 days" });
    expect(sent).toHaveLength(2);
  });

  it("stops when the account that queued it is deactivated, and stays stopped", async () => {
    const { client: leaver, user } = await clientFor("project_manager");
    const project = await newProject();
    const [first, second] = [await donorFor(project.id, pm, "First Donor"), await donorFor(project.id, pm, "Second Donor")];
    const image = await photo(project.id, "after");
    const release = holdJobs();
    const res = await post(leaver, project.id, { kind: "media", mediaIds: [image], donorIds: [first.id, second.id], from: "HOPE_OPERATIONS", text: "" });
    const other = await post(pm, project.id, { kind: "media", mediaIds: [image], donorIds: [first.id], from: "HOPE_OPERATIONS", text: "From a colleague" });
    // One donor's send had no answer before: it may have arrived.
    await asOperator((db) => db.query("UPDATE app.project_message_recipients SET attempts = 1 WHERE message_id = $1 AND donor_id = $2", [res.body.id, second.id]));
    expect((await manager.patch(`/v1/admin/users/${user.id}`, { isActive: false })).status).toBe(200);
    release();
    await drainJobs();
    await retryNow();
    expect(sent.map((s) => s.text)).toEqual(["From a colleague\n\nAfter"]);
    expect((await read(other.body.id)).counts.sent).toBe(1);
    expect((await read(res.body.id)).recipients.map((x) => [x.fullName, x.status])).toEqual([["First Donor", "cancelled"], ["Second Donor", "unconfirmed"]]);
    const [entry] = await query<{ new_data: Record<string, unknown> }>("SELECT new_data FROM app.audit_log WHERE action = 'PROJECT_MESSAGE_CANCELLED' AND record_id = $1", [res.body.id]);
    expect(entry?.new_data).toEqual({ donorsNotMessaged: 2, accountDeactivated: user.id });

    expect((await manager.patch(`/v1/admin/users/${user.id}`, { isActive: true })).status).toBe(200);
    await retryNow();
    expect(sent).toHaveLength(1);
  });

  it("writes a donor's name as it is", async () => {
    const project = await newProject();
    const donor = await donorFor(project.id, pm, "Ali $& Sons");
    await post(pm, project.id, { kind: "media", mediaIds: [await photo(project.id, "after")], donorIds: [donor.id], from: "HOPE_OPERATIONS", text: "Dear {name}" });
    await drainJobs();
    expect(sent.map((s) => s.text)).toEqual(["Dear Ali $& Sons\n\nAfter"]);
  });

  it("does not send a photo deleted meanwhile, nor to a donor whose donation was moved away", async () => {
    const a = await ready();
    answers = [problem("limit", 429)];
    const first = await a.make();
    expect((await manager.delete(`/v1/projects/${a.project.id}/images/${a.mediaIds[0]}`)).status).toBe(204);
    await retryNow();
    expect(await read(first.id)).toMatchObject({ files: [{ mediaId: null, thumbUrl: null }], recipients: [{ status: "failed", detail: "A photo or video was deleted from the project" }] });

    const b = await ready();
    answers = [problem("limit", 429)];
    const second = await b.make();
    await asOperator((db) => db.query("DELETE FROM app.donation_allocations WHERE project_id = $1", [b.project.id]));
    await retryNow();
    expect((await read(second.id)).recipients[0]?.status).toBe("failed");
    expect(sent).toHaveLength(2);
  });
});

describe("sending the completion report", () => {
  it("sends the donors' copy, without the other donors' names, once it is made", async () => {
    const project = await newProject();
    const donor = await donorFor(project.id, finance, "Report Reader");
    await donorFor(project.id, finance, "Secret Other Donor");
    await photo(project.id, "after");
    const body = { kind: "report" as const, donorIds: [donor.id], from: "Hope_club_ads", text: "Dear {name}, it is complete." };
    expect((await preview(manager, project.id)).report).toBeNull();
    expect((await post(manager, project.id, body)).status).toBe(409);

    expect((await pm.patch(`/v1/projects/${project.id}`, { estimatedCost: "2000", status: "completed" })).status).toBe(200);
    expect((await pm.post(`/v1/projects/${project.id}/completion-report`, {})).status).toBe(202);
    await drainJobs();
    const { report } = await preview(manager, project.id);
    expect(report?.ready).toBe(true);
    const created = await post(manager, project.id, body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await drainJobs();
    expect(sent).toHaveLength(1);
    const [pdf] = sent[0]?.attachments ?? [];
    expect(pdf).toMatchObject({ type: "document", filename: `${report?.reportNo}.pdf` });
    expect(sent[0]?.text).toBe("Dear Report Reader, it is complete.");
    expect(pdf?.data.toString()).not.toContain("Secret Other Donor");
    expect((await preview(manager, project.id)).donors.find((d) => d.donorId === donor.id)?.receivedReport).toBe(true);
    expect(((await manager.get(`/v1/projects/${project.id}/whatsapp/messages`)).body as { data: ProjectMessage[] }).data).toMatchObject([{ kind: "report", reportNo: report?.reportNo, files: [] }]);
  });
});
