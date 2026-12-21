/** Announcements: staff with `announcements:manage` write them, every donor account reads them. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  COOKIE_DONOR_CSRF,
  CSRF_HEADER,
  type Announcement,
  type AnnouncementList,
  type DonorAnnouncementList,
  type DonorSession,
} from "@hope/shared";
import { setMailer, type Mail } from "../../src/lib/mailer";
import { flushDonorBackground } from "../../src/modules/donor-portal/service";
import { Client, PASSWORD, clientFor, problem, query, slug, uniquePhone, type TestUser } from "../helpers";

const A = "/v1/announcements";
const D = "/v1/donor-portal/announcements";
const outbox: Mail[] = [];
let admin: Client;
let adminUser: TestUser;
let superAdmin: Client;

beforeAll(async () => {
  setMailer({ send: async (mail) => void outbox.push(mail) });
  ({ client: admin, user: adminUser } = await clientFor("admin"));
  ({ client: superAdmin } = await clientFor("super_admin"));
});

/** A donor's browser: sends the donor CSRF cookie on writes, as the portal does. */
class DonorClient extends Client {
  write(path: string, body?: unknown) {
    const csrf = this.cookies.get(COOKIE_DONOR_CSRF);
    return this.post(path, body, csrf ? { [CSRF_HEADER]: csrf } : {});
  }
}

/** A donor with a confirmed portal account, signed in. */
async function donor(): Promise<{ client: DonorClient; session: DonorSession }> {
  const email = `donor-${randomUUID()}@example.org`;
  const client = new DonorClient();
  expect((await client.post("/v1/donor-portal/auth/register", { fullName: "Amina Yusuf", email, password: PASSWORD })).status).toBe(202);
  await flushDonorBackground();
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(outbox.findLast((m) => m.to === email)?.text ?? "")?.[1] ?? "");
  const res = await client.post("/v1/donor-portal/auth/verify-email", { token, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { client, session: res.body.donor as DonorSession };
}

async function publish(by: Client, overrides: Record<string, unknown> = {}): Promise<Announcement> {
  const res = await by.post(A, { title: `Eid drive ${randomUUID().slice(0, 8)}`, body: "Our Eid ration drive starts on Monday.\nThank you for your support.", ...overrides });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Announcement;
}

const seenBy = async (client: DonorClient) => (await client.get(D)).body as DonorAnnouncementList;
const staffList = async (client: Client) => (await client.get(A)).body as AnnouncementList;

describe("who may write announcements", () => {
  it("super admins and administrators can; other roles, donors and visitors cannot", async () => {
    const created = await publish(admin);
    expect(created).toMatchObject({ status: "live", expiresOn: null, withdrawnAt: null, readCount: 0 });
    await publish(superAdmin);

    for (const role of ["finance", "project_manager", "viewer"] as const) {
      const { client } = await clientFor(role);
      expect((await client.get(A)).status, role).toBe(403);
      expect((await client.post(A, { title: "Not allowed", body: "No" })).status, role).toBe(403);
      expect((await client.patch(`${A}/${created.id}`, { title: "Changed by someone else" })).status, role).toBe(403);
      expect((await client.post(`${A}/${created.id}/withdraw`)).status, role).toBe(403);
    }
    expect((await new Client().get(A)).status).toBe(401);

    // A donor session is not a staff session: it reads through the donor portal only.
    const { client: donorClient } = await donor();
    expect((await donorClient.get(A)).status).toBe(401);
    // (Refused one step earlier than the session check: a donor has no staff CSRF token.)
    expect((await donorClient.write(A, { title: "From a donor", body: "No" })).status).toBe(403);
    // And a staff session cannot read or mark as a donor.
    expect((await admin.get(D)).status).toBe(401);
    expect((await admin.post(`${D}/read-all`)).status).toBe(403);
  });

  it("validates the title, the message and the last day", async () => {
    const bad = await admin.post(A, { title: "Hi", body: "   ", expiresOn: "2020-01-01" });
    expect(bad.status).toBe(422);
    expect(problem(bad).errors?.map((e) => e.path).sort()).toEqual(["body", "title"]);

    const past = await admin.post(A, { title: "Out of date", body: "Too late", expiresOn: "2020-01-01" });
    expect(past.status).toBe(422);
    expect(problem(past).errors?.[0]?.path).toBe("expiresOn");

    expect((await admin.post(A, { title: "x".repeat(121), body: "Fine" })).status).toBe(422);
    expect((await admin.post(A, { title: "Long message", body: "x".repeat(4001) })).status).toBe(422);
    expect((await admin.patch(`${A}/not-a-uuid`, { title: "Nothing" })).status).toBe(422);
    expect((await admin.patch(`${A}/${randomUUID()}`, { title: "Nothing" })).status).toBe(404);
    expect((await admin.post(`${A}/${randomUUID()}/withdraw`)).status).toBe(404);
  });

  it("records who wrote it, and hides a super admin's name from everyone else", async () => {
    const byAdmin = await publish(admin);
    const bySuper = await publish(superAdmin);
    expect(byAdmin.authorName).toBe("Test admin");
    expect(bySuper.authorName).toBe("Test super_admin");

    const forAdmin = (await staffList(admin)).data;
    expect(forAdmin.find((a) => a.id === byAdmin.id)?.authorName).toBe("Test admin");
    expect(forAdmin.find((a) => a.id === bySuper.id)).toMatchObject({ title: bySuper.title, authorName: null });
    expect((await staffList(superAdmin)).data.find((a) => a.id === bySuper.id)?.authorName).toBe("Test super_admin");

    const [entry] = await query<{ action: string; actor_id: string }>(
      "SELECT action, actor_id FROM audit_log WHERE table_name = 'announcements' AND record_id = $1",
      [byAdmin.id],
    );
    expect(entry).toEqual({ action: "INSERT", actor_id: adminUser.id });
  });
});

describe("what donors see", () => {
  it("every donor sees a live announcement, unread until they mark it themselves", async () => {
    const first = await donor();
    const second = await donor();
    // The audience counts accounts linked to a donor record: adding a phone number links them.
    for (const { client } of [first, second]) {
      expect((await client.write("/v1/donor-portal/me/phone", { phone: uniquePhone() })).status).toBe(200);
    }
    const announcement = await publish(admin);

    const mine = await seenBy(first.client);
    const shown = mine.data.find((a) => a.id === announcement.id);
    expect(shown).toEqual({ id: announcement.id, title: announcement.title, body: announcement.body, publishedAt: announcement.publishedAt, read: false });
    expect(mine.unreadCount).toBeGreaterThanOrEqual(1);
    // Nothing about staff reaches a donor: no author, no figures.
    expect(JSON.stringify(mine)).not.toContain("Test admin");

    // Marking needs the donor's own CSRF token, and is the donor's own mark.
    first.client.sendCsrf = false;
    expect((await first.client.post(`${D}/${announcement.id}/read`)).status).toBe(403);
    expect((await first.client.write(`${D}/${announcement.id}/read`)).status).toBe(204);
    expect((await first.client.write(`${D}/${announcement.id}/read`)).status).toBe(204);
    expect((await seenBy(first.client)).data.find((a) => a.id === announcement.id)?.read).toBe(true);
    expect((await seenBy(second.client)).data.find((a) => a.id === announcement.id)?.read).toBe(false);

    // Staff see how many donors have read it, out of how many it reaches.
    const list = await staffList(admin);
    expect(list.data.find((a) => a.id === announcement.id)?.readCount).toBe(1);
    expect(list.audience).toBeGreaterThanOrEqual(2);

    expect((await first.client.write(`${D}/not-a-uuid/read`)).status).toBe(422);
    expect((await first.client.write(`${D}/${randomUUID()}/read`)).status).toBe(404);
    expect((await new DonorClient().get(D)).status).toBe(401);
  });

  it("a donor who signs up later still sees what is live, and can mark everything read at once", async () => {
    const one = await publish(admin);
    const two = await publish(superAdmin);
    const late = await donor();
    const before = await seenBy(late.client);
    expect(before.data.filter((a) => [one.id, two.id].includes(a.id)).map((a) => a.read)).toEqual([false, false]);
    // Newest first.
    expect(before.data.findIndex((a) => a.id === two.id)).toBeLessThan(before.data.findIndex((a) => a.id === one.id));

    expect((await late.client.write(`${D}/read-all`)).status).toBe(204);
    const after = await seenBy(late.client);
    expect(after.unreadCount).toBe(0);
    expect(after.data.every((a) => a.read)).toBe(true);
    // A new one is unread again.
    const three = await publish(admin);
    expect(await seenBy(late.client)).toMatchObject({ unreadCount: 1, data: expect.arrayContaining([expect.objectContaining({ id: three.id, read: false })]) });
  });

  it("stops showing an announcement once it is withdrawn, and keeps it on record", async () => {
    const { client } = await donor();
    const announcement = await publish(admin);
    expect((await seenBy(client)).data.some((a) => a.id === announcement.id)).toBe(true);

    const withdrawn = await admin.post(`${A}/${announcement.id}/withdraw`);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body).toMatchObject({ status: "withdrawn" });
    expect(Date.parse((withdrawn.body as Announcement).withdrawnAt ?? "")).not.toBeNaN();

    expect((await seenBy(client)).data.some((a) => a.id === announcement.id)).toBe(false);
    expect((await client.write(`${D}/${announcement.id}/read`)).status).toBe(404);
    // Still listed for staff; cannot be edited back to life; withdrawing again changes nothing.
    expect((await staffList(admin)).data.find((a) => a.id === announcement.id)?.status).toBe("withdrawn");
    const edit = await admin.patch(`${A}/${announcement.id}`, { title: "Back again" });
    expect(edit.status).toBe(409);
    expect(slug(edit)).toBe("conflict");
    const again = await admin.post(`${A}/${announcement.id}/withdraw`);
    expect((again.body as Announcement).withdrawnAt).toBe((withdrawn.body as Announcement).withdrawnAt);
    // The API has no way to delete one, and neither has its database role.
    expect((await admin.delete(`${A}/${announcement.id}`)).status).toBe(404);
    await expect(query("DELETE FROM announcements WHERE id = $1", [announcement.id])).rejects.toMatchObject({ code: "42501" });
  });

  it("shows an announcement up to and including its last day", async () => {
    const { client } = await donor();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
    const announcement = await publish(admin, { expiresOn: today });
    expect(announcement).toMatchObject({ status: "live", expiresOn: today });
    expect((await seenBy(client)).data.some((a) => a.id === announcement.id)).toBe(true);

    // The day after its last day.
    await query("UPDATE announcements SET expires_on = (now() AT TIME ZONE 'Asia/Karachi')::date - 1 WHERE id = $1", [announcement.id]);
    expect((await seenBy(client)).data.some((a) => a.id === announcement.id)).toBe(false);
    expect((await staffList(admin)).data.find((a) => a.id === announcement.id)?.status).toBe("expired");

    // Staff can extend it, or remove the last day altogether.
    const extended = await admin.patch(`${A}/${announcement.id}`, { expiresOn: null });
    expect(extended.body).toMatchObject({ status: "live", expiresOn: null });
    expect((await seenBy(client)).data.some((a) => a.id === announcement.id)).toBe(true);
  });

  it("lets staff correct the wording without asking donors to read it again", async () => {
    const { client } = await donor();
    const announcement = await publish(admin);
    await client.write(`${D}/${announcement.id}/read`);

    const edited = await superAdmin.patch(`${A}/${announcement.id}`, { title: "Corrected title", body: "Corrected message" });
    expect(edited.status).toBe(200);
    // Still the first writer's announcement.
    expect(edited.body).toMatchObject({ title: "Corrected title", body: "Corrected message", authorName: "Test admin", readCount: 1 });
    expect((await seenBy(client)).data.find((a) => a.id === announcement.id)).toMatchObject({ title: "Corrected title", read: true });
    expect((await admin.patch(`${A}/${announcement.id}`, {})).status).toBe(422);
  });

  it("is not reachable inside an impersonation view of a role without the permission", async () => {
    const { user: viewer } = await clientFor("viewer");
    const started = await superAdmin.post(`/v1/admin/users/${viewer.id}/impersonate`);
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    expect((await superAdmin.get(`/v1/view-as/${started.body.id}${A.replace("/v1", "")}`)).status).toBe(403);
  });
});
