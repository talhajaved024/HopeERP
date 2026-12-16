import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Donor } from "@hope/shared";
import { seeAllRecordsInThisFile, asOperator, clientFor, makeUser, slug, type Client, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let finance: Client;
let financeId: string;

beforeAll(async () => {
  const created = await clientFor("finance");
  finance = created.client;
  financeId = created.user.id;
});

const rawDonor = (id: string) =>
  asOperator(async (db) =>
    (await db.query<Record<string, unknown>>("SELECT * FROM app.donors WHERE id = $1", [id])).rows[0] ?? {},
  );

describe("donor contact details are encrypted at rest", () => {
  it("stores no readable email or phone, yet the API returns them to allowed users", async () => {
    // The secret part of the address appears nowhere else (not in the name).
    const tag = randomUUID().slice(0, 8);
    const email = `Private.${tag}@Example.org`;
    const created = await finance.post("/v1/donors", { fullName: "Private Person", email, phone: "+92 300 7654321" });
    expect(created.status).toBe(201);
    const donor = created.body as Donor;
    expect(donor.email).toBe(email.toLowerCase());
    expect(donor.phone).toBe("+92 300 7654321");

    const row = await rawDonor(donor.id);
    expect(row).not.toHaveProperty("email");
    expect(row).not.toHaveProperty("phone");
    for (const column of ["email_enc", "phone_enc"]) {
      const bytes = row[column] as Buffer;
      expect(Buffer.isBuffer(bytes)).toBe(true);
      expect(bytes.toString("latin1")).not.toContain(tag);
      expect(bytes.toString("latin1")).not.toContain("7654321");
    }
    expect((row.email_hash as Buffer).length).toBe(32);

    // Nothing readable reaches the audit history either, and the explorer hides the ciphertext.
    const history = await asOperator((db) =>
      db.query("SELECT old_data, new_data FROM app.audit_log WHERE table_name = 'donors' AND record_id = $1", [donor.id]),
    );
    expect(JSON.stringify(history.rows)).not.toContain(tag.toLowerCase());
    expect(JSON.stringify(history.rows)).not.toContain("7654321");
    const { client: admin } = await clientFor("admin");
    const entry = (await admin.get(`/v1/admin/audit?table=donors&recordId=${donor.id}&action=INSERT`)).body.data[0];
    expect(entry.newData.email_enc).toBe("[redacted]");
    expect(entry.newData.email_hash).toBe("[redacted]");
  });

  it("finds donors by their full email or phone number, but not by fragments of them", async () => {
    const tag = randomUUID().slice(0, 8);
    const mailbox = `mbx${randomUUID().slice(0, 8)}`;
    const email = `${mailbox}@example.org`;
    const digits = String(Date.now()).slice(-7);
    const donor = (await finance.post("/v1/donors", { fullName: `Findable ${tag}`, email, phone: `+92 301 ${digits}` })).body as Donor;
    const ids = async (q: string) =>
      ((await finance.get(`/v1/donors?search=${encodeURIComponent(q)}`)).body.data as Donor[]).map((d) => d.id);

    expect(await ids(email.toUpperCase())).toEqual([donor.id]);
    expect(await ids(`92-301-${digits}`)).toEqual([donor.id]);
    expect(await ids(`Findable ${tag}`)).toEqual([donor.id]);
    expect(await ids(mailbox)).toEqual([]);

    // Changing the email moves the blind index with it; the old address no longer matches.
    await finance.patch(`/v1/donors/${donor.id}`, { email: `moved.${tag}@example.org` });
    expect(await ids(email)).toEqual([]);
    expect(await ids(`moved.${tag}@example.org`)).toEqual([donor.id]);
  });

  it("still refuses a second active donor with the same email, whatever its case", async () => {
    const email = `dup.${randomUUID().slice(0, 8)}@example.org`;
    expect((await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "First Dup", email })).status).toBe(201);
    const second = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Second Dup", email: email.toUpperCase() });
    expect(second.status).toBe(409);
    expect(slug(second)).toBe("conflict");
  });
});

describe("reads of personal and financial data are audited", () => {
  const readsOf = (recordId: string) =>
    asOperator(async (db) =>
      (await db.query<{ action: string; actor_id: string; table_name: string; on_behalf_of: string | null }>(
        "SELECT action, actor_id, table_name, on_behalf_of FROM app.audit_log WHERE record_id = $1 AND action IN ('VIEW', 'DOWNLOAD') ORDER BY id",
        [recordId],
      )).rows,
    );

  it("records who opened a donor or a donation", async () => {
    const donor = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Viewed Donor" })).body as Donor;
    expect((await finance.get(`/v1/donors/${donor.id}`)).status).toBe(200);
    expect(await readsOf(donor.id)).toEqual([{ action: "VIEW", actor_id: financeId, table_name: "donors", on_behalf_of: null }]);

    const donation = await finance.post(
      "/v1/donations",
      { donorId: donor.id, donationDate: "2026-08-01", amount: "50" },
      { "Idempotency-Key": randomUUID() },
    );
    expect((await finance.get(`/v1/donations/${donation.body.id}`)).status).toBe(200);
    expect(await readsOf(donation.body.id)).toEqual([{ action: "VIEW", actor_id: financeId, table_name: "donations", on_behalf_of: null }]);

    // A record that does not exist is not "viewed".
    const missing = randomUUID();
    expect((await finance.get(`/v1/donors/${missing}`)).status).toBe(404);
    expect(await readsOf(missing)).toEqual([]);
  });

  it("records an administrator's reads inside an impersonation view under the administrator", async () => {
    const { client: admin, user: adminUser } = await clientFor("admin");
    const target = await makeUser("finance");
    const donor = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Viewed Through View" })).body as Donor;
    const view = (await admin.post(`/v1/admin/users/${target.id}/impersonate`)).body.id as string;
    expect((await admin.get(`/v1/view-as/${view}/donors/${donor.id}`)).status).toBe(200);
    expect(await readsOf(donor.id)).toEqual([{ action: "VIEW", actor_id: adminUser.id, table_name: "donors", on_behalf_of: target.id }]);
  });
});

describe("label lists", () => {
  it("serves the audit log, import and timeline labels from the database", async () => {
    const lookups = (await finance.get("/v1/lookups")).body;
    expect(lookups.statuses.audit_table.map((t: { code: string }) => t.code)).toContain("donation_allocations");
    expect(lookups.statuses.audit_action).toContainEqual({ code: "view", label: "Viewed", tone: "neutral" });
    expect(lookups.statuses.timeline_event).toContainEqual({ code: "donation", label: "Donation", tone: "primary" });
    expect(lookups.statuses.import_status).toContainEqual({ code: "ready", label: "Ready to review", tone: "info" });
  });
});
