import assert from "node:assert/strict";
import sharp from "sharp";
import { afterAll, beforeAll, describe, it } from "vitest";
import { withAuditTx } from "../../src/db/tx";
import { users } from "../../src/db/tables";
import { setStorage, type ObjectStorage } from "../../src/lib/storage";
import { eq } from "drizzle-orm";
import { asOperator, clientFor, makeUser, memoryStorage, PASSWORD, slug, uniquePhone } from "../helpers";

describe("lookups", () => {
  it("serves roles, payment methods and status labels from the database", async () => {
    const { client: admin } = await clientFor("admin");
    const lookups = (await admin.get("/v1/lookups")).body;
    assert.deepEqual(lookups.roles.map((r: { code: string }) => r.code), ["admin", "finance", "project_manager", "viewer"]);
    assert.deepEqual(lookups.roles[0], {
      code: "admin",
      label: "Manager Operations",
      description:
        "Runs day-to-day operations: users, lookups, announcements and the audit log. Sees the records they added unless their role is set to see all records.",
      mfaRequired: true,
      isSuper: false,
      dataScope: "own",
    });
    // The six original methods, then the club's receiving accounts from its tracking sheet (0032).
    assert.deepEqual(lookups.paymentMethods.map((m: { code: string }) => m.code).slice(0, 9), ["bank_transfer", "card", "cash", "cheque", "online_gateway", "other", "hc_ubl", "jazzcash", "easypaisa"]);
    // The lists managed in Admin → Lookups, seeded from the sheet.
    assert.deepEqual(lookups.projectNames.slice(0, 5).map((p: { label: string }) => p.label), ["Water", "Gaza", "Itaam", "General", "Raashan"]);
    assert.ok(lookups.projectTypes.some((t: { label: string }) => t.label === "Water Bottles"));
    assert.ok(lookups.donationSources.some((s: { code: string }) => s.code === "regular_donor"));
    assert.deepEqual(lookups.statuses.gender.map((g: { code: string }) => g.code), ["female", "male"]);
    assert.deepEqual(lookups.statuses.payment_mode.map((m: { label: string }) => m.label), ["Full payment", "Installment"]);
    assert.deepEqual(lookups.statuses.project_status.map((s: { code: string }) => s.code), ["planned", "funded", "in_progress", "completed", "cancelled"]);
    assert.deepEqual(lookups.statuses.payment_status[1], { code: "partially_paid", label: "Partial", tone: "warning" });

    // Only a super admin ever sees the super admin role.
    const { client: superAdmin } = await clientFor("super_admin");
    const superRoles = (await superAdmin.get("/v1/lookups")).body.roles;
    assert.equal(superRoles[0].code, "super_admin");
    assert.equal(superRoles[0].isSuper, true);
  });

  it("rejects a payment method that is not in the table", async () => {
    const { client: finance } = await clientFor("finance");
    const donor = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Lookup Donor" });
    const res = await finance.post("/v1/donations", {
      donorId: donor.body.id,
      donationDate: "2026-08-01",
      amount: "100",
      payment: { method: "bitcoin", amount: "100", paymentDate: "2026-08-01" },
    }, { "idempotency-key": crypto.randomUUID() });
    assert.equal(res.status, 422);
  });
});

describe("super admin", () => {
  it("is invisible to other administrators", async () => {
    const { client: admin } = await clientFor("admin");
    const hidden = await makeUser("super_admin");

    const list = (await admin.get(`/v1/admin/users?search=${encodeURIComponent(hidden.email)}`)).body;
    assert.deepEqual(list.data, []);
    assert.equal((await admin.get("/v1/admin/users?role=super_admin")).status, 422);
    for (const res of [
      await admin.get(`/v1/admin/users/${hidden.id}`),
      await admin.patch(`/v1/admin/users/${hidden.id}`, { fullName: "Renamed" }),
      await admin.post(`/v1/admin/users/${hidden.id}/reset-mfa`),
      await admin.post(`/v1/admin/users/${hidden.id}/reset-password`, { password: PASSWORD }),
      await admin.get(`/v1/admin/users/${hidden.id}/sessions`),
      await admin.post(`/v1/admin/users/${hidden.id}/revoke-sessions`),
    ]) {
      assert.equal(res.status, 404);
    }

    const { client: superAdmin } = await clientFor("super_admin");
    const all = (await superAdmin.get(`/v1/admin/users?search=${encodeURIComponent(hidden.email)}`)).body;
    assert.equal(all.data.length, 1);
    assert.equal(all.data[0].roleLabel, "Super admin");
  });

  it("hides what super admins did from the other administrators' audit log", async () => {
    const { client: superAdmin, user: superUser } = await clientFor("super_admin");
    const donor = await superAdmin.post("/v1/donors", { phone: uniquePhone(), fullName: "Hidden Hand Donor" });
    const { client: admin } = await clientFor("admin");
    const audit = `/v1/admin/audit?table=donors&recordId=${donor.body.id}`;
    assert.deepEqual((await admin.get(audit)).body.data, []);
    const seen = (await superAdmin.get(audit)).body.data;
    assert.equal(seen.length, 1);
    assert.equal(seen[0].actorId, superUser.id);
    assert.deepEqual((await admin.get(`/v1/admin/audit?actorId=${superUser.id}`)).body.data, []);
  });

  it("is the only role that can grant or remove the super admin role", async () => {
    const { client: admin, user: adminUser } = await clientFor("admin");
    const plain = await makeUser("viewer");
    const create = { email: `x-${crypto.randomUUID()}@example.org`, fullName: "Would Be Super", password: PASSWORD };

    const denied = await admin.post("/v1/admin/users", { ...create, role: "super_admin" });
    assert.equal(denied.status, 422);
    assert.equal(slug(denied), "validation-failed");
    assert.equal((await admin.patch(`/v1/admin/users/${plain.id}`, { role: "super_admin" })).status, 422);
    assert.equal((await admin.patch(`/v1/admin/users/${plain.id}`, { role: "nope" })).status, 422);

    // The database refuses it too, whatever the API does.
    await assert.rejects(
      withAuditTx({ id: adminUser.id, ip: null }, (tx) => tx.update(users).set({ role: "super_admin" }).where(eq(users.id, plain.id))),
      (err: Error & { cause?: { code?: string } }) => (err.cause?.code ?? (err as { code?: string }).code) === "42501",
    );

    const { client: superAdmin, user: superUser } = await clientFor("super_admin");
    const created = await superAdmin.post("/v1/admin/users", { ...create, role: "super_admin" });
    assert.equal(created.status, 201);
    assert.equal(created.body.role, "super_admin");
    const demoted = await superAdmin.patch(`/v1/admin/users/${created.body.id}`, { role: "admin" });
    assert.equal(demoted.status, 200);
    assert.equal(demoted.body.roleLabel, "Manager Operations");
    // Nobody changes their own role, so at least one super admin always remains.
    assert.equal((await superAdmin.patch(`/v1/admin/users/${superUser.id}`, { role: "admin" })).status, 403);
  });
});

describe("profile pictures", () => {
  let objects: Map<string, { body: Buffer; contentType: string }>;
  let previous: ObjectStorage | undefined;

  beforeAll(async () => {
    const memory = memoryStorage();
    objects = memory.objects;
    previous = (await import("../../src/lib/storage")).getStorage();
    setStorage(memory.storage);
  });
  afterAll(() => {
    if (previous) setStorage(previous);
  });

  /** presign → the browser's PUT (simulated) → the key to send with the user. */
  async function upload(client: Awaited<ReturnType<typeof clientFor>>["client"], body: Buffer, mimeType = "image/png") {
    const presigned = await client.post("/v1/admin/users/avatar-uploads", { mimeType, bytes: body.length });
    assert.equal(presigned.status, 201);
    objects.set(presigned.body.key, { body, contentType: mimeType });
    return presigned.body.key as string;
  }

  it("stores a 256 px picture when a user is added or edited, and removes it on request", async () => {
    const { client: admin } = await clientFor("admin");
    const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#2a9d8f" } }).png().toBuffer();

    const created = await admin.post("/v1/admin/users", {
      email: `pic-${crypto.randomUUID()}@example.org`,
      fullName: "Pictured User",
      role: "viewer",
      password: PASSWORD,
      avatarKey: await upload(admin, png),
    });
    assert.equal(created.status, 201);
    assert.match(created.body.avatarUrl, /^https:\/\/storage\.test\/avatars\//);
    const stored = [...objects.keys()].filter((k) => k.startsWith(`avatars/${created.body.id}/`));
    assert.equal(stored.length, 1);
    const meta = await sharp(objects.get(stored[0] as string)?.body).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 256, 256]);
    assert.equal([...objects.keys()].some((k) => k.startsWith("quarantine/avatars/")), false);

    const replaced = await admin.patch(`/v1/admin/users/${created.body.id}`, { avatarKey: await upload(admin, png) });
    assert.equal(replaced.status, 200);
    assert.equal([...objects.keys()].filter((k) => k.startsWith(`avatars/${created.body.id}/`)).length, 1);
    assert.equal(objects.has(stored[0] as string), false);

    const removed = await admin.patch(`/v1/admin/users/${created.body.id}`, { avatarKey: null });
    assert.equal(removed.body.avatarUrl, null);
    assert.equal([...objects.keys()].some((k) => k.startsWith(`avatars/${created.body.id}/`)), false);
  });

  it("refuses pictures of 5 MB or more, and files that are not images", async () => {
    const { client: admin, user } = await clientFor("admin");
    const tooBig = await admin.post("/v1/admin/users/avatar-uploads", { mimeType: "image/jpeg", bytes: 5 * 1024 * 1024 + 1 });
    assert.equal(tooBig.status, 422);

    const fake = await upload(admin, Buffer.from("<script>not an image</script>"));
    const res = await admin.patch(`/v1/admin/users/${user.id}`, { avatarKey: fake });
    assert.equal(res.status, 422);
    assert.equal(objects.has(fake), false);
    const row = await asOperator((db) => db.query("SELECT avatar_key FROM app.users WHERE id = $1", [user.id]));
    assert.equal(row.rows[0].avatar_key, null);
  });
});
