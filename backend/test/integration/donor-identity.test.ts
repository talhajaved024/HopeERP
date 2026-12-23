/**
 * Donor identity (owner's rules, 16 Dec 2026): one donor per phone number, the phone step after
 * signing up, link requests staff confirm, setup codes staff give, sign-in with the Donor ID, the
 * donation's journey and the donors' copy of the completion report.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  COOKIE_DONOR_CSRF,
  CSRF_HEADER,
  canonicalDonorCode,
  type Donation,
  type Donor,
  type DonorAccessCodeIssued,
  type DonorDonation,
  type DonorDonationDetail,
  type DonorLinkRequest,
  type DonorPortalAccess,
  type DonorSession,
  type ImagePresigned,
  type Paginated,
  type Project,
} from "@hope/shared";
import { drainJobs } from "../../src/jobs/queue";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setMailer, type Mail } from "../../src/lib/mailer";
import { setStorage } from "../../src/lib/storage";
import { flushDonorBackground } from "../../src/modules/donor-portal/service";
import { canonicalPhone, phoneLookup } from "../../src/modules/donors/contacts";
import { approveWaiting, asOperator, Client, clientFor, memoryStorage, PASSWORD, problem, query, seeAllRecordsInThisFile, slug, uniquePhone } from "../helpers";

seeAllRecordsInThisFile();

const P = "/v1/donor-portal";
const outbox: Mail[] = [];
const { storage, objects } = memoryStorage();
let finance: Client;
let pm: Client;
let admin: Client;
let viewer: Client;

beforeAll(async () => {
  setMailer({ send: async (mail) => void outbox.push(mail) });
  setStorage(storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  ({ client: finance } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: admin } = await clientFor("admin"));
  ({ client: viewer } = await clientFor("viewer"));
});

beforeEach(() => {
  outbox.length = 0;
});

class DonorClient extends Client {
  write(path: string, body?: unknown) {
    const csrf = this.cookies.get(COOKIE_DONOR_CSRF);
    return this.post(path, body, csrf ? { [CSRF_HEADER]: csrf } : {});
  }
}

const newEmail = () => `identity-${randomUUID()}@example.org`;
const key = () => ({ "Idempotency-Key": randomUUID() });
const linkToken = (mail: Mail | undefined) => decodeURIComponent(/token=([^\s&]+)/.exec(mail?.text ?? "")?.[1] ?? "");

async function staffDonor(body: Record<string, unknown> = {}): Promise<Donor> {
  const res = await finance.post("/v1/donors", { fullName: "Staff Donor", phone: uniquePhone(), ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donor;
}

async function staffDonation(donorId: string, amount = "100000", payment?: string): Promise<Donation> {
  const res = await finance.post(
    "/v1/donations",
    { donorId, donationDate: "2026-11-10", amount, ...(payment ? { payment: { method: "cash", amount: payment, paymentDate: "2026-11-12" } } : {}) },
    key(),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donation;
}

/** A confirmed account that has not given its phone number yet. */
async function confirmed(email = newEmail(), fullName = "Portal Person"): Promise<{ client: DonorClient; donor: DonorSession; email: string }> {
  const client = new DonorClient();
  expect((await client.post(`${P}/auth/register`, { fullName, email, password: PASSWORD })).status).toBe(202);
  await flushDonorBackground();
  const res = await client.post(`${P}/auth/verify-email`, { token: linkToken(outbox.findLast((m) => m.to === email)), password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { client, donor: res.body.donor as DonorSession, email };
}

const addPhone = (client: DonorClient, phone: string) => client.write(`${P}/me/phone`, { phone });
const requestsFor = async (donorId: string) =>
  ((await admin.get("/v1/donor-link-requests?status=all&limit=100")).body as Paginated<DonorLinkRequest>).data.filter((r) => r.donorId === donorId);

describe("one donor per phone number", () => {
  it("reads every way of writing a Pakistani mobile number as the same number", () => {
    for (const written of ["0300 1234567", "+92 300 1234567", "0092-300-1234567", "300 1234567", "(0300) 123-4567"]) {
      expect(canonicalPhone(written)).toBe("923001234567");
    }
    expect(phoneLookup("0300 1234567").equals(phoneLookup("+92 300 1234567"))).toBe(true);
    expect(phoneLookup("0300 1234567").equals(phoneLookup("0300 1234568"))).toBe(false);
    // A foreign number keeps its country code.
    expect(canonicalPhone("+44 20 7946 0958")).toBe("442079460958");
  });

  it("refuses a second donor with the same number, however it is written, and names the first", async () => {
    const local = `0${uniquePhone().replace(/^\+92 /, "").replace(/\s/g, "")}`;
    const first = await staffDonor({ fullName: "First Holder", phone: local });
    const international = `+92 ${local.slice(1, 4)} ${local.slice(4)}`;
    const second = await finance.post("/v1/donors", { fullName: "Second Holder", phone: international });
    expect(second.status).toBe(409);
    expect(problem(second).errors).toEqual([{ path: "phone", message: `This phone number is already on donor ${first.donorCode} (First Holder)` }]);

    // Editing another donor onto the number is refused too; keeping one's own number is fine.
    const other = await staffDonor();
    expect((await finance.patch(`/v1/donors/${other.id}`, { phone: international })).status).toBe(409);
    expect((await finance.patch(`/v1/donors/${first.id}`, { phone: international, city: "Lahore" })).status).toBe(200);

    // A removed donor frees the number.
    expect((await finance.delete(`/v1/donors/${first.id}`)).status).toBe(204);
    expect((await finance.post("/v1/donors", { fullName: "Next Holder", phone: local })).status).toBe(201);
  });

  it("leaves donors that shared a number before the rule as they are, and lets nobody else take it", async () => {
    const phone = uniquePhone();
    const first = await staffDonor({ fullName: "Earlier Holder", phone });
    const second = await staffDonor({ fullName: "Earlier Sharer" });
    // As migration 0048 found them on 16 Dec 2026: two active donors with one number, both marked.
    await asOperator(async (db) => {
      await db.query("UPDATE app.donors SET phone_shared_before_rule = true WHERE id = ANY($1::uuid[])", [[first.id, second.id]]);
      await db.query(
        "UPDATE app.donors SET phone_enc = f.phone_enc, phone_hash = f.phone_hash FROM app.donors f WHERE f.id = $1 AND app.donors.id = $2",
        [first.id, second.id],
      );
    });

    // Both keep working: saving with their own number is not a new claim on it.
    expect((await finance.patch(`/v1/donors/${second.id}`, { city: "Karachi" })).status).toBe(200);
    expect((await finance.patch(`/v1/donors/${second.id}`, { phone, notes: "Same number" })).status).toBe(200);
    // Nobody new gets it.
    const third = await finance.post("/v1/donors", { fullName: "Third Holder", phone });
    expect(third.status).toBe(409);
    expect(problem(third).errors?.[0]?.message).toContain(first.donorCode);
    // A portal account typing it is sent to the club: staff know which record is whose.
    const { client } = await confirmed();
    const typed = await addPhone(client, phone);
    expect([typed.status, slug(typed)]).toEqual([409, "phone-shared"]);

    // A donor that gets its own number is covered by the rule from then on.
    expect((await finance.patch(`/v1/donors/${second.id}`, { phone: uniquePhone() })).status).toBe(200);
    const row = await asOperator((db) => db.query<{ shared: boolean }>("SELECT phone_shared_before_rule AS shared FROM app.donors WHERE id = $1", [second.id]));
    expect(row.rows[0]?.shared).toBe(false);
  });

  it("is enforced by the database itself", async () => {
    const donor = await staffDonor();
    await expect(
      query("INSERT INTO donors (donor_code, full_name, phone_enc, phone_hash) SELECT app.next_donor_code(), 'Copy', phone_enc, phone_hash FROM donors WHERE id = $1", [donor.id]),
    ).rejects.toMatchObject({ code: "23505", constraint: "donors_phone_hash_uq" });
  });
});

describe("the phone step after signing up", () => {
  it("links at once when the record with that number also has the account's confirmed address", async () => {
    const { client, email } = await confirmed();
    // Staff add the donor after the account was made, with the same address and a number.
    const phone = uniquePhone();
    const record = await staffDonor({ fullName: "Address And Phone", email, phone });
    const res = await addPhone(client, phone);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "active", donorId: record.id, donorCode: record.donorCode, fullName: "Address And Phone" });
    expect((await client.get(`${P}/donations`)).status).toBe(200);
  });

  it("waits for staff when the number is on a staff-added record, shows nothing until then, and links on confirmation", async () => {
    const phone = uniquePhone();
    const record = await staffDonor({ fullName: "Waiting Record", phone });
    const donation = await staffDonation(record.id, "25000");
    const { client, donor } = await confirmed(newEmail(), "Claims The Record");

    const res = await addPhone(client, `0${phone.replace(/^\+92 /, "").replace(/\s/g, "")}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "pending_confirmation", donorId: null, linkRequest: { status: "pending", note: null } });
    // Nothing of the record is shown while staff decide, and nothing new was created.
    const blocked = await client.get(`${P}/donations/${donation.id}`);
    expect([blocked.status, slug(blocked)]).toEqual([403, "donor-not-linked"]);
    expect(await query("SELECT 1 FROM donors WHERE full_name = 'Claims The Record'")).toEqual([]);
    // Another number while waiting is refused.
    const second = await addPhone(client, uniquePhone());
    expect([second.status, slug(second)]).toEqual([409, "link-request-pending"]);

    // Staff are told, see the request on the donor's page, and decide it.
    const bell = (await admin.get("/v1/notifications")).body.data as { kind: string; href: string }[];
    expect(bell.find((n) => n.kind === "donor_link_request")?.href).toBe(`/donors/${record.id}`);
    const access = (await admin.get(`/v1/donors/${record.id}/portal-access`)).body as DonorPortalAccess;
    expect(access).toMatchObject({ status: "pending", account: null, canManage: true });
    expect(access.pendingRequests).toEqual([
      expect.objectContaining({ requestedName: "Claims The Record", requestedEmail: expect.stringContaining("@example.org"), signInMethod: "password", status: "pending" }),
    ]);
    const requestId = access.pendingRequests[0]!.id;
    // Only those who may change donors decide.
    expect((await viewer.post(`/v1/donor-link-requests/${requestId}/confirm`)).status).toBe(403);
    const decision = await finance.post(`/v1/donor-link-requests/${requestId}/confirm`);
    expect(decision.status, JSON.stringify(decision.body)).toBe(200);
    expect(decision.body).toMatchObject({ status: "confirmed", decidedByName: expect.any(String) });
    expect((await finance.post(`/v1/donor-link-requests/${requestId}/confirm`)).status).toBe(409);

    // The donor's next request sees the record and its donations.
    expect((await client.get(`${P}/me`)).body).toMatchObject({ state: "active", donorId: record.id, accountId: donor.accountId, linkRequest: null });
    expect(((await client.get(`${P}/donations`)).body.data as DonorDonation[]).map((d) => d.id)).toEqual([donation.id]);
    expect(((await admin.get(`/v1/donors/${record.id}/portal-access`)).body as DonorPortalAccess).status).toBe("active");
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'DONOR_LINK_CONFIRMED' AND record_id = $1", [record.id])).length).toBe(1);
  });

  it("tells the donor when staff reject the link, and never asks staff about that record again", async () => {
    const phone = uniquePhone();
    const record = await staffDonor({ fullName: "Not Theirs", phone });
    const { client } = await confirmed();
    await addPhone(client, phone);
    const [request] = await requestsFor(record.id);
    const rejected = await admin.post(`/v1/donor-link-requests/${request!.id}/reject`, { note: "Please call the office." });
    expect(rejected.status).toBe(200);

    expect((await client.get(`${P}/me`)).body).toMatchObject({
      state: "needs_phone",
      donorId: null,
      linkRequest: { status: "rejected", note: "Please call the office." },
    });
    const again = await addPhone(client, phone);
    expect([again.status, slug(again)]).toEqual([409, "link-rejected"]);
    // Their own number makes their own record.
    const own = await addPhone(client, uniquePhone());
    expect(own.body).toMatchObject({ state: "active", linkRequest: null });
    expect(own.body.donorId).not.toBe(record.id);
  });

  it("lets the donor withdraw a waiting request", async () => {
    const phone = uniquePhone();
    const record = await staffDonor({ phone });
    const { client } = await confirmed();
    await addPhone(client, phone);
    const cancelled = await client.write(`${P}/me/link-request/cancel`);
    expect(cancelled.body).toMatchObject({ state: "needs_phone", linkRequest: null });
    expect((await requestsFor(record.id)).map((r) => r.status)).toEqual(["cancelled"]);
    const decided = await admin.post(`/v1/donor-link-requests/${(await requestsFor(record.id))[0]!.id}/confirm`);
    expect(decided.status).toBe(409);
  });

  it("refuses a number whose record already has a portal account", async () => {
    const phone = uniquePhone();
    const record = await staffDonor({ phone });
    const owner = await confirmed();
    await addPhone(owner.client, phone);
    await admin.post(`/v1/donor-link-requests/${(await requestsFor(record.id))[0]!.id}/confirm`);

    const latecomer = await confirmed();
    const res = await addPhone(latecomer.client, phone);
    expect([res.status, slug(res)]).toEqual([409, "record-has-account"]);
  });

  it("confirming one account refuses the others waiting for the same record", async () => {
    const phone = uniquePhone();
    const record = await staffDonor({ phone });
    const a = await confirmed();
    const b = await confirmed();
    await addPhone(a.client, phone);
    await addPhone(b.client, phone);
    const pending = await requestsFor(record.id);
    expect(pending).toHaveLength(2);
    const chosen = pending.find((r) => r.status === "pending")!;
    expect((await admin.post(`/v1/donor-link-requests/${chosen.id}/confirm`)).status).toBe(200);
    expect((await requestsFor(record.id)).map((r) => r.status).sort()).toEqual(["confirmed", "rejected"]);
  });
});

describe("portal access given by staff: Donor ID and setup code", () => {
  async function issue(donorId: string, client = finance): Promise<DonorAccessCodeIssued> {
    const res = await client.post(`/v1/donors/${donorId}/portal-access/code`);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers["cache-control"]).toContain("no-store");
    return res.body as DonorAccessCodeIssued;
  }

  it("sets up an account with the Donor ID and code, which then signs in with the Donor ID", async () => {
    const record = await staffDonor({ fullName: "Code Donor" });
    const donation = await staffDonation(record.id, "4000");
    const issued = await issue(record.id);
    expect(issued).toMatchObject({ donorCode: record.donorCode, fullName: "Code Donor", resetsExistingAccount: false });
    expect(issued.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(Math.round((Date.parse(issued.expiresAt) - Date.now()) / 86_400_000)).toBe(7);
    // The code is stored only as a keyed hash.
    const [stored] = await query<{ code_hash: Buffer }>("SELECT code_hash FROM donor_access_codes WHERE donor_id = $1", [record.id]);
    expect(stored?.code_hash.includes(Buffer.from(issued.code.replace("-", "")))).toBe(false);
    expect(((await finance.get(`/v1/donors/${record.id}/portal-access`)).body as DonorPortalAccess)).toMatchObject({
      status: "code_issued",
      code: { attemptsLeft: 5 },
    });

    // Typed loosely, as people do: lower case, no dash, the short Donor ID.
    const shortCode = `dn-${String(Number(record.donorCode.slice(3)))}`;
    expect(canonicalDonorCode(shortCode)).toBe(record.donorCode);
    const check = await new DonorClient().post(`${P}/auth/setup/check`, { donorCode: shortCode, code: issued.code.toLowerCase().replace("-", "") });
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({ fullName: "Code Donor" });

    const client = new DonorClient();
    const mismatch = await client.post(`${P}/auth/setup`, { donorCode: record.donorCode, code: issued.code, password: PASSWORD, confirmPassword: "something else" });
    expect([mismatch.status, problem(mismatch).errors?.[0]?.path]).toEqual([422, "confirmPassword"]);
    const done = await client.post(`${P}/auth/setup`, { donorCode: record.donorCode, code: issued.code, password: PASSWORD, confirmPassword: PASSWORD });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.donor).toMatchObject({ state: "active", donorId: record.id, email: null, hasPassword: true, google: false });
    expect(((await client.get(`${P}/donations`)).body.data as DonorDonation[]).map((d) => d.id)).toEqual([donation.id]);

    // Used up.
    expect((await new DonorClient().post(`${P}/auth/setup/check`, { donorCode: record.donorCode, code: issued.code })).status).toBe(422);
    // The Donor ID is the sign-in name, however it is written.
    const login = await new DonorClient().post(`${P}/auth/login`, { identifier: shortCode.toUpperCase(), password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.donor.donorId).toBe(record.id);
    const wrong = await new DonorClient().post(`${P}/auth/login`, { identifier: record.donorCode, password: "not the password 42" });
    const unknown = await new DonorClient().post(`${P}/auth/login`, { identifier: "DN-987654", password: PASSWORD });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(problem(wrong).detail).toBe(problem(unknown).detail);

    expect(((await finance.get(`/v1/donors/${record.id}/portal-access`)).body as DonorPortalAccess)).toMatchObject({
      status: "active",
      code: null,
      account: { setUpWithCode: true, hasPassword: true, google: false, email: null },
    });
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'DONOR_SETUP_COMPLETED' AND record_id = $1", [record.id])).length).toBe(1);
  });

  it("gives one answer for every refusal, and cancels a code after five wrong tries", async () => {
    const record = await staffDonor();
    const issued = await issue(record.id);
    const attempt = (code: string, donorCode = record.donorCode) => new DonorClient().post(`${P}/auth/setup/check`, { donorCode, code });

    const unknownDonor = await attempt(issued.code, "DN-987655");
    const wrongCode = await attempt("ZZZZ-ZZZZ");
    expect([unknownDonor.status, wrongCode.status]).toEqual([422, 422]);
    expect(problem(unknownDonor).errors).toEqual(problem(wrongCode).errors);
    expect((await attempt("nope")).status).toBe(422);

    for (let i = 0; i < 4; i++) await attempt("ZZZZ-ZZZY");
    // Five wrong codes in all: the right one no longer works.
    expect((await attempt(issued.code)).status).toBe(422);
    expect(((await finance.get(`/v1/donors/${record.id}/portal-access`)).body as DonorPortalAccess).status).toBe("none");
  });

  it("refuses an expired code, and a new code cancels the previous one", async () => {
    const record = await staffDonor();
    const first = await issue(record.id);
    const second = await issue(record.id);
    expect(second.code).not.toBe(first.code);
    expect((await new DonorClient().post(`${P}/auth/setup/check`, { donorCode: record.donorCode, code: first.code })).status).toBe(422);
    expect((await new DonorClient().post(`${P}/auth/setup/check`, { donorCode: record.donorCode, code: second.code })).status).toBe(200);

    await query("UPDATE donor_access_codes SET created_at = now() - interval '8 days', expires_at = now() - interval '1 second' WHERE donor_id = $1 AND revoked_at IS NULL", [record.id]);
    expect((await new DonorClient().post(`${P}/auth/setup/check`, { donorCode: record.donorCode, code: second.code })).status).toBe(422);

    const third = await issue(record.id);
    expect((await finance.post(`/v1/donors/${record.id}/portal-access/code/revoke`)).status).toBe(204);
    expect((await new DonorClient().post(`${P}/auth/setup/check`, { donorCode: record.donorCode, code: third.code })).status).toBe(422);
  });

  it("a code for a donor who already has an account sets a new password and ends their sessions", async () => {
    const record = await staffDonor();
    const original = await issue(record.id);
    const client = new DonorClient();
    await client.post(`${P}/auth/setup`, { donorCode: record.donorCode, code: original.code, password: PASSWORD, confirmPassword: PASSWORD });
    expect((await client.get(`${P}/me`)).status).toBe(200);

    const reset = await issue(record.id);
    expect(reset.resetsExistingAccount).toBe(true);
    const next = "a fresh passphrase for 2027";
    const done = await new DonorClient().post(`${P}/auth/setup`, { donorCode: record.donorCode, code: reset.code, password: next, confirmPassword: next });
    expect(done.status).toBe(200);
    expect((await client.get(`${P}/me`)).status).toBe(401);
    expect((await new DonorClient().post(`${P}/auth/login`, { identifier: record.donorCode, password: PASSWORD })).status).toBe(401);
    expect((await new DonorClient().post(`${P}/auth/login`, { identifier: record.donorCode, password: next })).status).toBe(200);
    expect((await query("SELECT 1 FROM donor_accounts WHERE donor_id = $1", [record.id])).length).toBe(1);
  });

  it("is managed only by staff who may change donors, and not for a closed account", async () => {
    const record = await staffDonor();
    expect((await viewer.post(`/v1/donors/${record.id}/portal-access/code`)).status).toBe(403);
    const seen = (await viewer.get(`/v1/donors/${record.id}/portal-access`)).body as DonorPortalAccess;
    expect(seen).toMatchObject({ status: "none", canManage: false, pendingRequests: [] });
    expect((await finance.post(`/v1/donors/${randomUUID()}/portal-access/code`)).status).toBe(404);

    const issued = await issue(record.id);
    await new DonorClient().post(`${P}/auth/setup`, { donorCode: record.donorCode, code: issued.code, password: PASSWORD, confirmPassword: PASSWORD });
    await asOperator((db) => db.query("UPDATE app.donor_accounts SET is_active = false WHERE donor_id = $1", [record.id]));
    expect((await finance.post(`/v1/donors/${record.id}/portal-access/code`)).status).toBe(409);
    expect(((await finance.get(`/v1/donors/${record.id}/portal-access`)).body as DonorPortalAccess).status).toBe("inactive");
  });

  it("setting up from a code closes requests from other accounts for that record", async () => {
    const phone = uniquePhone();
    const record = await staffDonor({ phone });
    const stranger = await confirmed();
    await addPhone(stranger.client, phone);
    const issued = await issue(record.id);
    await new DonorClient().post(`${P}/auth/setup`, { donorCode: record.donorCode, code: issued.code, password: PASSWORD, confirmPassword: PASSWORD });
    expect((await requestsFor(record.id)).map((r) => r.status)).toEqual(["cancelled"]);
    expect((await stranger.client.get(`${P}/me`)).body).toMatchObject({ state: "needs_phone", donorId: null });
  });
});

describe("the journey of a donation, and the completed project's report", () => {
  const jpeg = () => sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 10, g: 90, b: 160 } } }).jpeg().toBuffer();

  it("follows the donation from the gift to the completed project, and hands the donor a report without other donors' names", async () => {
    const record = await staffDonor({ fullName: "Journey Donor" });
    const donation = await staffDonation(record.id, "1000", "1000");
    const receipt = await finance.post("/v1/receipts", { donationId: donation.id, email: false });
    expect(receipt.status).toBe(202);
    const issued = await finance.post(`/v1/donors/${record.id}/portal-access/code`);
    const client = new DonorClient();
    await client.post(`${P}/auth/setup`, { donorCode: record.donorCode, code: issued.body.code, password: PASSWORD, confirmPassword: PASSWORD });

    // Recorded and paid, nothing more yet.
    let card = ((await client.get(`${P}/donations`)).body.data as DonorDonation[])[0]!;
    expect(card.currentStep).toMatchObject({ key: "paid", label: "Payment received", reachedAt: "2026-11-12" });

    const project = (await pm.post("/v1/projects", { title: "Hand pump", projectType: "Water pump", estimatedCost: "1500" })).body as Project;
    expect((await finance.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "1000" })).status).toBe(201);
    // Another donor funds the rest: their name must never reach this donor.
    const other = await staffDonor({ fullName: "Other Funder Name" });
    const otherDonation = await staffDonation(other.id, "500", "500");
    expect((await finance.post("/v1/allocations", { donationId: otherDonation.id, projectId: project.id, amount: "500" })).status).toBe(201);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "in_progress", progressPct: 50 })).status).toBe(200);
    const file = await jpeg();
    const presigned = (await pm.post(`/v1/projects/${project.id}/images/presign`, { mimeType: "image/jpeg", bytes: file.length, stage: "after" })).body as ImagePresigned;
    await storage.put(presigned.key, file, "image/jpeg");
    await pm.post(`/v1/projects/${project.id}/images/confirm`, { key: presigned.key });
    await drainJobs();
    await approveWaiting(project.id);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "completed", progressPct: 100 })).status).toBe(200);
    const report = await pm.post(`/v1/projects/${project.id}/completion-report`, { summary: "Done." });
    expect(report.status, JSON.stringify(report.body)).toBe(202);
    await drainJobs();

    const detail = (await client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail;
    expect(detail.journey.steps.map((s) => [s.key, s.reachedAt !== null])).toEqual([
      ["recorded", true],
      ["paid", true],
      ["allocated", true],
      ["in_progress", true],
      ["completed", true],
    ]);
    expect(detail.journey.steps.map((s) => s.label)).toEqual(["Donation received", "Payment received", "Assigned to a project", "Work under way", "Project completed"]);
    expect(detail.currentStep.key).toBe("completed");
    const types = detail.journey.events.map((e) => e.type);
    expect(types.slice(0, 3)).toEqual(["donation_recorded", "payment_received", "receipt_issued"]);
    expect(types).toEqual(expect.arrayContaining(["allocated", "project_status", "media_added", "completion_report"]));
    expect(types.indexOf("allocated")).toBeLessThan(types.indexOf("project_status"));
    expect(detail.journey.events.filter((e) => e.type === "project_status").map((e) => e.type === "project_status" && e.status)).toEqual([
      "in_progress",
      "completed",
    ]);
    expect(detail.journey.events.find((e) => e.type === "media_added")).toMatchObject({ projectId: project.id, stage: "after", photos: 1, videos: 0 });
    expect(detail.completionReports).toEqual([expect.objectContaining({ projectId: project.id, projectTitle: "Hand pump" })]);
    expect(JSON.stringify(detail)).not.toContain("Other Funder Name");

    // The donors' copy: the same report without the "Funded by" names.
    const download = await client.get(`${P}/projects/${project.id}/completion-report`);
    expect(download.status).toBe(302);
    const location = String(download.headers.location);
    expect(location).toContain("-donor.pdf");
    const donorCopy = [...objects].find(([k]) => k.endsWith("-donor.pdf") && location.includes(k));
    expect(donorCopy?.[1].body.toString()).not.toContain("Other Funder Name");
    expect(donorCopy?.[1].body.toString()).not.toContain("Journey Donor");
    const staffCopy = objects.get(donorCopy![0].replace("-donor.pdf", ".pdf"));
    expect(staffCopy?.body.toString()).toContain("Other Funder Name");
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'DONOR_REPORT_DOWNLOADED' AND record_id = $1", [project.id])).length).toBe(1);

    // Only for donors whose donation funds the project.
    const outsider = await confirmed();
    await addPhone(outsider.client, uniquePhone());
    expect((await outsider.client.get(`${P}/projects/${project.id}/completion-report`)).status).toBe(404);
    card = ((await client.get(`${P}/donations`)).body.data as DonorDonation[])[0]!;
    expect(card.currentStep.key).toBe("completed");
  });

  it("does not count project history from before the donation joined it", async () => {
    const record = await staffDonor();
    const issued = await finance.post(`/v1/donors/${record.id}/portal-access/code`);
    const client = new DonorClient();
    await client.post(`${P}/auth/setup`, { donorCode: record.donorCode, code: issued.body.code, password: PASSWORD, confirmPassword: PASSWORD });

    const project = (await pm.post("/v1/projects", { title: "Long running", projectType: "Water pump", estimatedCost: "9000" })).body as Project;
    const early = await staffDonor();
    const earlyDonation = await staffDonation(early.id, "100", "100");
    await finance.post("/v1/allocations", { donationId: earlyDonation.id, projectId: project.id, amount: "100" });
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "in_progress" })).status).toBe(200);
    await asOperator((db) => db.query("UPDATE app.project_status_history SET changed_at = changed_at - interval '1 day' WHERE project_id = $1", [project.id]));

    const donation = await staffDonation(record.id, "200");
    await finance.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "200" });
    const detail = (await client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail;
    expect(detail.journey.events.filter((e) => e.type === "project_status")).toEqual([]);
    // Already under way when this donation joined: that step counts from the allocation.
    const allocated = detail.journey.steps.find((s) => s.key === "allocated")!.reachedAt;
    expect(detail.journey.steps.find((s) => s.key === "in_progress")!.reachedAt).toBe(allocated);
    expect(detail.journey.steps.find((s) => s.key === "paid")!.reachedAt).toBeNull();
    expect(detail.currentStep.key).toBe("in_progress");
  });

  it("records every project status change in the history table", async () => {
    const project = (await pm.post("/v1/projects", { title: "Tracked", projectType: "Water pump" })).body as Project;
    await pm.patch(`/v1/projects/${project.id}`, { title: "Tracked again" });
    const rows = await query<{ status: string }>("SELECT status FROM project_status_history WHERE project_id = $1 ORDER BY id", [project.id]);
    expect(rows.map((r) => r.status)).toEqual(["planned"]);
  });
});
