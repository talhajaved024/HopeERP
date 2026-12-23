/** Donor portal: registration, linking by verified email, sign-in, isolation, media, Google. */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  COOKIE_ACCESS,
  COOKIE_DONOR_ACCESS,
  COOKIE_DONOR_CSRF,
  COOKIE_DONOR_REFRESH,
  CSRF_HEADER,
  type Donation,
  type DonationMediaList,
  type Donor,
  type DonorDonation,
  type DonorDonationDetail,
  type DonorSession,
  type ImagePresigned,
  type JobStatus,
  type Project,
} from "@hope/shared";
import { drainJobs } from "../../src/jobs/queue";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { setMailer, type Mail } from "../../src/lib/mailer";
import { setStorage } from "../../src/lib/storage";
import { setGoogleExchange } from "../../src/modules/donor-portal/google";
import { GOOGLE_ADDRESS_UNCONFIRMED, flushDonorBackground, googleSignIn } from "../../src/modules/donor-portal/service";
import { sniffVideo } from "../../src/modules/donation-media/service";
import { canonicalEmail, mailboxLookup } from "../../src/modules/donors/contacts";
import { approveWaiting, asOperator, Client, clientFor, memoryStorage, PASSWORD, problem, query, seeAllRecordsInThisFile, slug, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

const P = "/v1/donor-portal";
const outbox: Mail[] = [];
const { storage, objects } = memoryStorage();
let finance: Client;
let pm: Client;
let admin: Client;

beforeAll(async () => {
  setMailer({ send: async (mail) => void outbox.push(mail) });
  setStorage(storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  ({ client: finance } = await clientFor("finance"));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: admin } = await clientFor("admin"));
});

beforeEach(() => {
  outbox.length = 0;
});

/** A donor's browser: sends the donor CSRF cookie on writes, as the portal does. */
class DonorClient extends Client {
  write(path: string, body?: unknown) {
    const csrf = this.cookies.get(COOKIE_DONOR_CSRF);
    return this.post(path, body, csrf ? { [CSRF_HEADER]: csrf } : {});
  }
}

const newEmail = () => `donor-${randomUUID()}@example.org`;
const key = () => ({ "Idempotency-Key": randomUUID() });
const linkToken = (mail: Mail | undefined) => decodeURIComponent(/token=([^\s&]+)/.exec(mail?.text ?? "")?.[1] ?? "");

async function staffDonor(email: string | null, fullName = "Existing Donor"): Promise<Donor> {
  const res = await finance.post("/v1/donors", { phone: uniquePhone(), fullName, ...(email ? { email } : {}) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donor;
}

async function staffDonation(donorId: string, amount = "100000", payment?: string): Promise<Donation> {
  const res = await finance.post(
    "/v1/donations",
    {
      donorId,
      donationDate: "2026-11-10",
      amount,
      purpose: "Clean water",
      ...(payment ? { payment: { method: "cash", amount: payment, paymentDate: "2026-11-10" } } : {}),
    },
    key(),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Donation;
}

type LinkedSession = DonorSession & { donorId: string; donorCode: string };

/** Registers and confirms an account, without the phone step; returns the signed-in donor client. */
async function confirmed(email = newEmail(), fullName = "Amina Yusuf"): Promise<{ client: DonorClient; email: string; donor: DonorSession }> {
  const client = new DonorClient();
  expect((await client.post(`${P}/auth/register`, { fullName, email, password: PASSWORD })).status).toBe(202);
  await flushDonorBackground();
  const token = linkToken(outbox.findLast((m) => m.to === email));
  const res = await client.post(`${P}/auth/verify-email`, { token, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { client, email, donor: res.body.donor as DonorSession };
}

/**
 * Registers, confirms and, when the address matched no record, adds a phone number nobody has
 * (which makes the donor record): a donor with the whole portal open.
 */
async function registered(email = newEmail(), fullName = "Amina Yusuf"): Promise<{ client: DonorClient; email: string; donor: LinkedSession }> {
  const { client, donor } = await confirmed(email, fullName);
  if (donor.state === "active") return { client, email, donor: donor as LinkedSession };
  const added = await client.write(`${P}/me/phone`, { phone: uniquePhone() });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  expect(added.body).toMatchObject({ state: "active" });
  return { client, email, donor: added.body as LinkedSession };
}

describe("registration and email confirmation", () => {
  it("creates nothing usable until the address is confirmed with the link and the password", async () => {
    const email = newEmail();
    const client = new DonorClient();
    expect((await client.post(`${P}/auth/register`, { fullName: "Amina Yusuf", email, password: PASSWORD })).status).toBe(202);
    await flushDonorBackground();

    // The address is stored encrypted; the link is stored only as a hash and lasts 24 hours.
    const [account] = await query<{ id: string; email_enc: Buffer; donor_id: string | null; email_verified_at: string | null }>(
      "SELECT id, email_enc, donor_id, email_verified_at FROM donor_accounts ORDER BY created_at DESC LIMIT 1",
    );
    expect(account?.email_enc.includes(Buffer.from(email))).toBe(false);
    expect(account?.donor_id).toBeNull();
    expect(account?.email_verified_at).toBeNull();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.text).toContain("expires in 24 hours");
    const token = linkToken(outbox[0]);
    const [stored] = await query<{ hours: number }>(
      "SELECT round(extract(epoch FROM expires_at - now()) / 3600)::int AS hours FROM donor_email_tokens WHERE account_id = $1",
      [account?.id],
    );
    expect(stored?.hours).toBe(24);

    // The right password, before confirming: refused, and told why.
    const early = await client.post(`${P}/auth/login`, { email, password: PASSWORD });
    expect(early.status).toBe(403);
    expect(slug(early)).toBe("email-not-verified");
    expect(client.cookies.has(COOKIE_DONOR_ACCESS)).toBe(false);

    // The link without the registration password does not confirm anything.
    const wrong = await client.post(`${P}/auth/verify-email`, { token, password: "not the password at all" });
    expect(wrong.status).toBe(422);
    expect(problem(wrong).errors?.[0]?.path).toBe("password");

    const ok = await client.post(`${P}/auth/verify-email`, { token, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(client.cookies.has(COOKIE_DONOR_ACCESS)).toBe(true);
    expect(client.cookies.has(COOKIE_ACCESS)).toBe(false);
    // Single use.
    expect((await new DonorClient().post(`${P}/auth/verify-email`, { token, password: PASSWORD })).status).toBe(422);
  });

  it("links to the existing donor record with that address, and shows its donations", async () => {
    const email = newEmail();
    const existing = await staffDonor(email, "Bilal Ahmed");
    const donation = await staffDonation(existing.id, "50000", "20000");

    const { client, donor } = await registered(email, "B. Ahmed");
    expect(donor.donorId).toBe(existing.id);
    // The name staff recorded stays; nothing new was created.
    expect(donor.fullName).toBe("Bilal Ahmed");
    expect(donor.donorCode).toBe(existing.donorCode);

    const list = (await client.get(`${P}/donations`)).body.data as DonorDonation[];
    expect(list.map((d) => d.id)).toEqual([donation.id]);
    expect(list[0]).toMatchObject({ amount: "50000.00", amountPaid: "20000.00", amountRemaining: "30000.00", status: "partially_paid" });
  });

  it("asks for the phone number first when no record matches, then creates the record and tells staff", async () => {
    const pending = await confirmed(newEmail(), "Zara Newcomer");
    // No record yet: the portal must ask for the number before anything else.
    expect(pending.donor).toMatchObject({ state: "needs_phone", donorId: null, donorCode: null, linkRequest: null });
    const blocked = await pending.client.get(`${P}/donations`);
    expect([blocked.status, slug(blocked)]).toEqual([403, "donor-not-linked"]);
    expect((await pending.client.get(`${P}/me`)).status).toBe(200);
    expect(await query("SELECT 1 FROM donors WHERE full_name = 'Zara Newcomer'")).toEqual([]);

    const phone = uniquePhone();
    const bad = await pending.client.write(`${P}/me/phone`, { phone: "call me" });
    expect([bad.status, problem(bad).errors?.[0]?.path]).toEqual([422, "phone"]);
    const added = await pending.client.write(`${P}/me/phone`, { phone });
    expect(added.status).toBe(200);
    const donor = added.body as LinkedSession;
    const email = pending.email;
    expect(donor).toMatchObject({ state: "active", fullName: "Zara Newcomer" });
    const [row] = await query<{ full_name: string; donor_code: string; created_by: string | null }>(
      "SELECT full_name, donor_code, created_by FROM donors WHERE id = $1",
      [donor.donorId],
    );
    expect(row).toMatchObject({ full_name: "Zara Newcomer", created_by: null });
    // Staff see the number they would have typed.
    expect(((await admin.get(`/v1/donors/${donor.donorId}`)).body as Donor).phone).toBe(phone);
    // Once set, the donor cannot change it here.
    const again = await pending.client.write(`${P}/me/phone`, { phone: uniquePhone() });
    expect([again.status, slug(again)]).toEqual([409, "phone-already-set"]);
    expect(donor.donorCode).toMatch(/^DN-\d{6}$/);
    // Staff find the new record by its (encrypted) address, and get a notification about it.
    const found = (await finance.get(`/v1/donors?search=${encodeURIComponent(email)}`)).body.data as Donor[];
    expect(found.map((d) => d.id)).toEqual([donor.donorId]);
    const bell = (await admin.get("/v1/notifications")).body.data as { kind: string; subject: string; href: string }[];
    expect(bell.find((n) => n.kind === "donor_registered" && n.subject === "Zara Newcomer")?.href).toBe(`/donors/${donor.donorId}`);
  });

  it("answers the same for a new and a taken address, and never replaces a confirmed account", async () => {
    const { email } = await registered();
    outbox.length = 0;
    const again = await new DonorClient().post(`${P}/auth/register`, { fullName: "Someone Else", email, password: "another long password 99" });
    expect(again.status).toBe(202);
    await flushDonorBackground();
    // The owner is told; no new link is issued and the password is unchanged.
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.subject).toContain("already have a donor account");
    expect(outbox[0]?.text).not.toContain("token=");
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: "another long password 99" })).status).toBe(401);
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD })).status).toBe(200);
  });

  it("lets the real owner take over an address someone else registered but never confirmed", async () => {
    const email = newEmail();
    await new DonorClient().post(`${P}/auth/register`, { fullName: "Squatter", email, password: "squatter password 12345" });
    await flushDonorBackground();
    const firstLink = linkToken(outbox[0]);
    const { donor } = await registered(email, "Real Owner");
    expect(donor.fullName).toBe("Real Owner");
    // The first link died when the address was registered again.
    expect((await new DonorClient().post(`${P}/auth/verify-email`, { token: firstLink, password: "squatter password 12345" })).status).toBe(422);
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: "squatter password 12345" })).status).toBe(401);
  });

  it("validates input and limits registrations per address", async () => {
    const bad = await new DonorClient().post(`${P}/auth/register`, { fullName: "A", email: "nope", password: "short" });
    expect(bad.status).toBe(422);
    expect(problem(bad).errors?.map((e) => e.path).sort()).toEqual(["email", "fullName", "password"]);

    const email = newEmail();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await new DonorClient().post(`${P}/auth/register`, { fullName: "Repeat", email, password: PASSWORD })).status);
    await flushDonorBackground();
    expect(statuses).toEqual([202, 202, 202, 429]);
  });
});

describe("sign-in and sessions", () => {
  it("signs in with separate donor cookies, rotates them, and signs out", async () => {
    const { email } = await registered();
    const client = new DonorClient();
    const res = await client.post(`${P}/auth/login`, { email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect([...client.cookies.keys()].sort()).toEqual([COOKIE_DONOR_ACCESS, COOKIE_DONOR_CSRF, COOKIE_DONOR_REFRESH].sort());
    expect((await client.get(`${P}/me`)).body).toMatchObject({ email, hasPassword: true, google: false });

    // Writes need the donor's own CSRF token.
    client.sendCsrf = false;
    expect((await client.post(`${P}/auth/refresh`)).status).toBe(403);
    const before = client.cookies.get(COOKIE_DONOR_REFRESH);
    expect((await client.write(`${P}/auth/refresh`)).status).toBe(204);
    expect(client.cookies.get(COOKIE_DONOR_REFRESH)).not.toBe(before);

    expect((await client.write(`${P}/auth/logout`)).status).toBe(204);
    expect(client.cookies.has(COOKIE_DONOR_ACCESS)).toBe(false);
  });

  it("keeps a donor signed in for 30 days, also after days without a visit, and never longer", async () => {
    const { client, donor } = await registered();
    const sessions = () =>
      query<{ days: number }>(
        "SELECT round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM donor_sessions WHERE account_id = $1 AND revoked_at IS NULL",
        [donor.accountId],
      );
    expect((await sessions())[0]?.days).toBe(30);

    // Ten days without a visit (staff sessions end after 12 hours unused): still signed in.
    await query("UPDATE donor_sessions SET created_at = now() - interval '10 days', expires_at = expires_at - interval '10 days' WHERE account_id = $1", [donor.accountId]);
    expect((await client.write(`${P}/auth/refresh`)).status).toBe(204);
    // Renewing does not push the end date out: it is still 30 days from signing in.
    expect((await sessions())[0]?.days).toBe(20);

    // Past the 30 days the session is over.
    await query("UPDATE donor_sessions SET expires_at = now() - interval '1 minute' WHERE account_id = $1 AND revoked_at IS NULL", [donor.accountId]);
    expect((await client.write(`${P}/auth/refresh`)).status).toBe(401);
  });

  it("refuses the old access token the moment the donor signs out", async () => {
    const { client } = await registered();
    const stolen = new DonorClient();
    stolen.cookies.set(COOKIE_DONOR_ACCESS, client.cookies.get(COOKIE_DONOR_ACCESS) ?? "");
    expect((await stolen.get(`${P}/me`)).status).toBe(200);
    await client.write(`${P}/auth/logout`);
    expect((await stolen.get(`${P}/me`)).status).toBe(401);
  });

  it("revokes the whole session when a used refresh token comes back", async () => {
    const { client } = await registered();
    const old = client.cookies.get(COOKIE_DONOR_REFRESH) ?? "";
    expect((await client.write(`${P}/auth/refresh`)).status).toBe(204);

    const thief = new DonorClient();
    thief.cookies.set(COOKIE_DONOR_REFRESH, old);
    thief.cookies.set(COOKIE_DONOR_CSRF, client.cookies.get(COOKIE_DONOR_CSRF) ?? "");
    expect((await thief.write(`${P}/auth/refresh`)).status).toBe(401);
    // The legitimate session is ended too: someone else held its token.
    expect((await client.write(`${P}/auth/refresh`)).status).toBe(401);
    const rows = await query("SELECT 1 FROM audit_log WHERE action = 'DONOR_REFRESH_REUSE'");
    expect(rows.length).toBeGreaterThan(0);
  });

  it("gives one answer for a wrong password and an unknown address, and locks after five failures", async () => {
    const { email } = await registered();
    const unknown = await new DonorClient().post(`${P}/auth/login`, { email: newEmail(), password: PASSWORD });
    const wrong = await new DonorClient().post(`${P}/auth/login`, { email, password: "definitely wrong 123" });
    expect([unknown.status, wrong.status]).toEqual([401, 401]);
    expect(problem(unknown).detail).toBe(problem(wrong).detail);

    // Five failures in all (each from a new address, so only the account's own counter applies).
    for (let i = 0; i < 4; i++) await new DonorClient().post(`${P}/auth/login`, { email, password: "definitely wrong 123" });
    const locked = await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD });
    expect(locked.status).toBe(401);
    expect(problem(locked).detail).toBe(problem(wrong).detail);

    // Security assessment SEC-002: the owner of the mailbox does not have to wait for the lock
    // (or for an attacker to stop). The emailed reset link unlocks the account at once.
    outbox.length = 0;
    expect((await new DonorClient().post(`${P}/auth/forgot-password`, { email })).status).toBe(202);
    await flushDonorBackground();
    const next = "a recovered passphrase 2026";
    expect((await new DonorClient().post(`${P}/auth/reset-password`, { token: linkToken(outbox[0]), password: next })).status).toBe(204);
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: next })).status).toBe(200);
    const stillWrong = await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD });
    expect([stillWrong.status, problem(stillWrong).detail]).toEqual([401, problem(wrong).detail]);
  });

  it("resets a forgotten password with a single-use link and signs the donor out everywhere", async () => {
    const { client, email } = await registered();
    outbox.length = 0;
    expect((await new DonorClient().post(`${P}/auth/forgot-password`, { email })).status).toBe(202);
    expect((await new DonorClient().post(`${P}/auth/forgot-password`, { email: newEmail() })).status).toBe(202);
    await flushDonorBackground();
    expect(outbox.map((m) => m.to)).toEqual([email]);
    expect(outbox[0]?.text).toContain("/donor/reset-password?token=");
    const token = linkToken(outbox[0]);

    // The page can ask whether the link still works, without using it up: 5 minutes, like staff links.
    const check = () => new DonorClient().post(`${P}/auth/check-link`, { token, purpose: "reset" });
    const usable = await check();
    expect(usable.status).toBe(200);
    const secondsLeft = (Date.parse(usable.body.expiresAt) - Date.now()) / 1000;
    expect(secondsLeft).toBeGreaterThan(4 * 60);
    expect(secondsLeft).toBeLessThanOrEqual(5 * 60);
    expect((await check()).status).toBe(200);
    // A reset link is not a confirmation link, and an unknown one is not a link at all.
    expect((await new DonorClient().post(`${P}/auth/check-link`, { token, purpose: "verify" })).status).toBe(422);
    expect((await new DonorClient().post(`${P}/auth/check-link`, { token: "x".repeat(43), purpose: "reset" })).status).toBe(422);

    const next = "a brand new passphrase 2026";
    expect((await new DonorClient().post(`${P}/auth/reset-password`, { token, password: next })).status).toBe(204);
    expect((await new DonorClient().post(`${P}/auth/reset-password`, { token, password: next })).status).toBe(422);
    // Used: the page now says so as it opens.
    expect((await check()).status).toBe(422);
    expect((await client.get(`${P}/me`)).status).toBe(401);
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD })).status).toBe(401);
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: next })).status).toBe(200);
  });
});

describe("emailed links stop working on time", () => {
  it("a reset link is refused after 5 minutes, by the check and by the reset itself", async () => {
    const { email, donor } = await registered();
    outbox.length = 0;
    await new DonorClient().post(`${P}/auth/forgot-password`, { email });
    await flushDonorBackground();
    const token = linkToken(outbox[0]);
    expect(outbox[0]?.text).toContain("expires in 5 minutes");
    expect((await new DonorClient().post(`${P}/auth/check-link`, { token, purpose: "reset" })).status).toBe(200);

    // Five minutes and a second later.
    await query("UPDATE donor_email_tokens SET expires_at = now() - interval '1 second' WHERE account_id = $1 AND purpose = 'reset'", [donor.accountId]);
    const check = await new DonorClient().post(`${P}/auth/check-link`, { token, purpose: "reset" });
    expect(check.status).toBe(422);
    expect(problem(check).errors?.[0]?.path).toBe("token");
    const reset = await new DonorClient().post(`${P}/auth/reset-password`, { token, password: "a perfectly fine passphrase 9" });
    expect(reset.status).toBe(422);
    // The old password still works: nothing was changed by the dead link.
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD })).status).toBe(200);
  });

  it("a confirmation link reports its 24 hours, and is refused once they are over", async () => {
    const email = newEmail();
    await new DonorClient().post(`${P}/auth/register`, { fullName: "Late Confirmer", email, password: PASSWORD });
    await flushDonorBackground();
    const token = linkToken(outbox.findLast((m) => m.to === email));
    const usable = await new DonorClient().post(`${P}/auth/check-link`, { token, purpose: "verify" });
    expect(usable.status).toBe(200);
    expect(Math.round((Date.parse(usable.body.expiresAt) - Date.now()) / 3_600_000)).toBe(24);

    await query("UPDATE donor_email_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = sha256($1::bytea)", [token]);
    expect((await new DonorClient().post(`${P}/auth/check-link`, { token, purpose: "verify" })).status).toBe(422);
    expect((await new DonorClient().post(`${P}/auth/verify-email`, { token, password: PASSWORD })).status).toBe(422);
  });
});

describe("a donor session and a staff session never stand in for each other", () => {
  it("staff routes refuse a donor, donor routes refuse staff", async () => {
    const { client } = await registered();
    expect((await client.get("/v1/donors")).status).toBe(401);
    expect((await client.get("/v1/auth/me")).status).toBe(401);
    expect((await client.get("/v1/donations")).status).toBe(401);

    expect((await finance.get(`${P}/me`)).status).toBe(401);
    expect((await finance.get(`${P}/donations`)).status).toBe(401);

    // A donor token placed in the staff cookie (or the reverse) is not accepted either.
    const swapped = new Client();
    swapped.cookies.set(COOKIE_ACCESS, client.cookies.get(COOKIE_DONOR_ACCESS) ?? "");
    expect((await swapped.get("/v1/donors")).status).toBe(401);
    const reversed = new Client();
    reversed.cookies.set(COOKIE_DONOR_ACCESS, finance.cookies.get(COOKIE_ACCESS) ?? "");
    expect((await reversed.get(`${P}/me`)).status).toBe(401);
  });

  it("is not reachable inside an impersonation view", async () => {
    const res = await admin.get(`/v1/view-as/${randomUUID()}/donor-portal/me`);
    expect([401, 403, 404]).toContain(res.status);
  });
});

describe("what a donor can see", () => {
  it("only their own donations: another donor's are not found", async () => {
    const mine = await registered();
    const theirs = await registered();
    const donation = await staffDonation(theirs.donor.donorId, "7000");

    expect(((await mine.client.get(`${P}/donations`)).body.data as DonorDonation[]).length).toBe(0);
    const res = await mine.client.get(`${P}/donations/${donation.id}`);
    expect(res.status).toBe(404);
    expect((await theirs.client.get(`${P}/donations/${donation.id}`)).status).toBe(200);
    expect((await mine.client.get(`${P}/donations/not-a-uuid`)).status).toBe(422);
    expect((await new DonorClient().get(`${P}/donations`)).status).toBe(401);
  });

  it("shows the projects a donation funds with their progress, and nothing about budgets or other donors", async () => {
    const { client, donor } = await registered();
    const donation = await staffDonation(donor.donorId, "100000", "100000");
    const project = (await pm.post("/v1/projects", { title: "Village well", projectType: "Water pump", deploymentArea: "Tharparkar", estimatedCost: "900000" })).body as Project;
    expect((await finance.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "60000" })).status).toBe(201);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "in_progress", progressPct: 40 })).status).toBe(200);
    // Another donor funds the same project.
    const other = await staffDonor(null, "Other Funder");
    const otherDonation = await staffDonation(other.id, "500000");
    await finance.post("/v1/allocations", { donationId: otherDonation.id, projectId: project.id, amount: "500000" });

    const detail = (await client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail;
    expect(detail.projects).toEqual([
      expect.objectContaining({ id: project.id, title: "Village well", status: "in_progress", progressPct: 40, amount: "60000.00", deploymentArea: "Tharparkar" }),
    ]);
    const text = JSON.stringify(detail);
    expect(text).not.toContain("900000");
    expect(text).not.toContain("Other Funder");
    expect(text).not.toContain("500000");
  });

  it("lets a donor download their own receipt, never another donor's or a voided one", async () => {
    const mine = await registered();
    const theirs = await registered();
    const donation = await staffDonation(mine.donor.donorId, "9000", "9000");
    const issued = await finance.post("/v1/receipts", { donationId: donation.id, email: false });
    expect(issued.status, JSON.stringify(issued.body)).toBe(202);
    await drainJobs();
    const receiptId = issued.body.receiptId as string;

    const detail = (await mine.client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail;
    expect(detail.receipts).toEqual([expect.objectContaining({ id: receiptId, pdfReady: true, amount: "9000.00" })]);

    const download = await mine.client.get(`${P}/receipts/${receiptId}/download`);
    expect(download.status).toBe(302);
    expect(String(download.headers.location)).toContain("receipts/");
    expect((await theirs.client.get(`${P}/receipts/${receiptId}/download`)).status).toBe(404);
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'DONOR_RECEIPT_DOWNLOADED' AND record_id = $1", [receiptId])).length).toBe(1);

    expect((await finance.post(`/v1/receipts/${receiptId}/void`, { reason: "Issued in error" })).status).toBe(200);
    expect((await mine.client.get(`${P}/receipts/${receiptId}/download`)).status).toBe(404);
    expect(((await mine.client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail).receipts).toEqual([]);
  });

  it("stops at once when staff remove the donor record", async () => {
    const { client, donor } = await registered();
    expect((await client.get(`${P}/donations`)).status).toBe(200);
    expect((await finance.delete(`/v1/donors/${donor.donorId}`)).status).toBe(204);
    expect((await client.get(`${P}/donations`)).status).toBe(401);
  });
});

describe("photos and videos for a donation", () => {
  const jpeg = () =>
    sharp({ create: { width: 1600, height: 1200, channels: 3, background: { r: 20, g: 120, b: 110 } } })
      .withExif({ IFD0: { Copyright: "PRIVATE-EXIF-MARKER" } })
      .jpeg()
      .toBuffer();
  /** The first bytes of an MP4 file: a 32-byte `ftyp` box, brand isom. */
  const mp4 = (size = 4096) => {
    const file = Buffer.alloc(size, 7);
    file.writeUInt32BE(32, 0);
    file.write("ftypisom", 4, "latin1");
    return file;
  };

  async function upload(donationId: string, file: Buffer, mimeType: string, caption?: string, client = finance): Promise<JobStatus> {
    const presigned = await client.post(`/v1/donations/${donationId}/media/presign`, { mimeType, bytes: file.length });
    expect(presigned.status, JSON.stringify(presigned.body)).toBe(201);
    const { key: objectKey } = presigned.body as ImagePresigned;
    await storage.put(objectKey, file, mimeType);
    const confirmed = await client.post(`/v1/donations/${donationId}/media/confirm`, { key: objectKey, caption });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(202);
    await drainJobs();
    return (await client.get(`/v1/jobs/${confirmed.body.jobId}`)).body as JobStatus;
  }

  it("publishes a photo (re-encoded, metadata removed) and a video, and shows both to the donor", async () => {
    const { client, donor } = await registered();
    const donation = await staffDonation(donor.donorId);

    expect((await upload(donation.id, await jpeg(), "image/jpeg", "The well on day one")).result).toMatchObject({ accepted: true });
    expect((await upload(donation.id, mp4(), "video/mp4", "Water flowing")).result).toMatchObject({ accepted: true });

    const staffView = (await finance.get(`/v1/donations/${donation.id}/media`)).body as DonationMediaList;
    expect(staffView.donorHasAccount).toBe(true);
    expect(staffView.data.map((m) => [m.kind, m.mimeType, m.caption])).toEqual([
      ["image", "image/webp", "The well on day one"],
      ["video", "video/mp4", "Water flowing"],
    ]);
    // Nothing is left in quarantine; the stored photo no longer carries the camera's metadata.
    expect([...objects.keys()].filter((k) => k.startsWith("quarantine/donations/"))).toEqual([]);
    const stored = [...objects].filter(([k]) => k.startsWith(`donations/${donation.id}/media/`));
    expect(stored.map(([k]) => k.split(".").pop()).sort()).toEqual(["mp4", "webp", "webp", "webp"]);
    for (const [, object] of stored) expect(object.body.includes(Buffer.from("PRIVATE-EXIF-MARKER"))).toBe(false);

    const detail = (await client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail;
    expect(detail.media.map((m) => [m.kind, m.source, m.caption])).toEqual([
      ["image", "donation", "The well on day one"],
      ["video", "donation", "Water flowing"],
    ]);
    expect(detail.media[0]?.thumbUrl).toContain(`donations/${donation.id}/media/`);
    expect(detail.media[1]?.thumbUrl).toBeNull();
    expect(detail.media[1]?.url).toMatch(/\.mp4\?/);
    const card = ((await client.get(`${P}/donations`)).body.data as DonorDonation[])[0];
    expect(card).toMatchObject({ mediaCount: 2 });
    expect(card?.coverUrl).toContain("400.webp");
  });

  it("also shows the photos of the projects a donation funds, the result first", async () => {
    const { client, donor } = await registered();
    const donation = await staffDonation(donor.donorId);
    const project = (await pm.post("/v1/projects", { title: "Solar school", projectType: "Solar" })).body as Project;
    await finance.post("/v1/allocations", { donationId: donation.id, projectId: project.id, amount: "1000" });
    for (const stage of ["before", "after"] as const) {
      const file = await jpeg();
      const presigned = (await pm.post(`/v1/projects/${project.id}/images/presign`, { mimeType: "image/jpeg", bytes: file.length, stage })).body as ImagePresigned;
      await storage.put(presigned.key, file, "image/jpeg");
      await pm.post(`/v1/projects/${project.id}/images/confirm`, { key: presigned.key });
    }
    await drainJobs();
    // Not before Manager Operations approved them.
    expect(((await client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail).media).toEqual([]);
    await approveWaiting(project.id);

    const detail = (await client.get(`${P}/donations/${donation.id}`)).body as DonorDonationDetail;
    expect(detail.media.map((m) => [m.source, m.stage, m.projectTitle])).toEqual([
      ["project", "after", "Solar school"],
      ["project", "before", "Solar school"],
    ]);
    // A donor whose donation does not fund the project sees none of them.
    const other = await registered();
    const unrelated = await staffDonation(other.donor.donorId);
    expect(((await other.client.get(`${P}/donations/${unrelated.id}`)).body as DonorDonationDetail).media).toEqual([]);
  });

  it("rejects files that are not what they claim, and uploads that are too large", async () => {
    const donor = await staffDonor(null);
    const donation = await staffDonation(donor.id);
    expect((await upload(donation.id, Buffer.from("<html><script>alert(1)</script></html>"), "video/mp4")).result).toMatchObject({ accepted: false });
    expect((await upload(donation.id, Buffer.from("not an image"), "image/png")).result).toMatchObject({ accepted: false });
    // A QuickTime file renamed to .mp4 is refused: browsers do not play it.
    const mov = mp4();
    mov.write("ftypqt  ", 4, "latin1");
    expect((await upload(donation.id, mov, "video/mp4")).result).toMatchObject({ accepted: false });
    expect(((await finance.get(`/v1/donations/${donation.id}/media`)).body as DonationMediaList).data).toEqual([]);
    expect([...objects.keys()].filter((k) => k.startsWith("quarantine/donations/"))).toEqual([]);

    const tooBig = await finance.post(`/v1/donations/${donation.id}/media/presign`, { mimeType: "video/mp4", bytes: 100 * 1024 * 1024 + 1 });
    expect(tooBig.status).toBe(422);
    expect((await finance.post(`/v1/donations/${donation.id}/media/presign`, { mimeType: "video/mp4", bytes: 100 * 1024 * 1024 })).status).toBe(201);
    expect((await finance.post(`/v1/donations/${donation.id}/media/presign`, { mimeType: "image/jpeg", bytes: 10 * 1024 * 1024 + 1 })).status).toBe(422);
    expect((await finance.post(`/v1/donations/${donation.id}/media/presign`, { mimeType: "video/quicktime", bytes: 10 })).status).toBe(422);
  });

  it("recognises video containers by their first bytes", () => {
    expect(sniffVideo(mp4(64))).toBe("mp4");
    expect(sniffVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("webm");
    expect(sniffVideo(Buffer.from("GIF89a..........."))).toBeNull();
    expect(sniffVideo(Buffer.alloc(3))).toBeNull();
  });

  it("is managed by staff who may edit donations; an upload for one donation cannot be confirmed on another", async () => {
    const donor = await staffDonor(null);
    const a = await staffDonation(donor.id);
    const b = await staffDonation(donor.id);
    const { client: viewer } = await clientFor("viewer");

    expect((await viewer.get(`/v1/donations/${a.id}/media`)).status).toBe(200);
    expect((await viewer.post(`/v1/donations/${a.id}/media/presign`, { mimeType: "image/jpeg", bytes: 10 })).status).toBe(403);
    expect((await new Client().get(`/v1/donations/${a.id}/media`)).status).toBe(401);
    expect((await finance.get(`/v1/donations/${randomUUID()}/media`)).status).toBe(404);

    const presigned = (await finance.post(`/v1/donations/${a.id}/media/presign`, { mimeType: "image/jpeg", bytes: 10 })).body as ImagePresigned;
    const crossed = await finance.post(`/v1/donations/${b.id}/media/confirm`, { key: presigned.key });
    expect(crossed.status).toBe(422);
    expect(problem(crossed).errors?.[0]?.path).toBe("key");

    await upload(a.id, await jpeg(), "image/jpeg", "First");
    const [media] = ((await finance.get(`/v1/donations/${a.id}/media`)).body as DonationMediaList).data;
    expect((await finance.patch(`/v1/donations/${a.id}/media/${media?.id}`, { caption: "Renamed" })).body).toMatchObject({ caption: "Renamed" });
    expect((await finance.patch(`/v1/donations/${b.id}/media/${media?.id}`, { caption: "Wrong donation" })).status).toBe(404);
    expect((await viewer.delete(`/v1/donations/${a.id}/media/${media?.id}`)).status).toBe(403);
    expect((await finance.delete(`/v1/donations/${a.id}/media/${media?.id}`)).status).toBe(204);
    expect([...objects.keys()].filter((k) => k.startsWith(`donations/${a.id}/media/`))).toEqual([]);
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'DONATION_MEDIA_DELETED' AND record_id = $1", [media?.id])).length).toBe(1);
  });
});

describe("Google sign-in", () => {
  it("is off without Google credentials", async () => {
    expect((await new DonorClient().get(`${P}/auth/config`)).body).toEqual({ google: false });
    expect((await new DonorClient().get(`${P}/auth/google/start`)).status).toBe(404);
    const back = await new DonorClient().get(`${P}/auth/google/callback?code=x&state=y`);
    expect(back.status).toBe(302);
    expect(String(back.headers.location)).toContain("/login?as=donor&error=google");
  });
});

const ctx = { ip: "203.0.113.9", ua: "test" };
/** A Google Workspace identity for one of the test addresses (Google runs that mailbox). */
const workspace = (email: string, name: string | null = null, sub = `g-${randomUUID()}`) => ({ sub, email, name, hostedDomain: "example.org" });
/** A Gmail address nobody else in the test run has, written with dots as people do. */
const newGmail = () => `amina.yusuf.${randomUUID().replace(/-/g, "")}@gmail.com`;
const gmail = (email: string, name: string | null = null, sub = `g-${randomUUID()}`) => ({ sub, email, name, hostedDomain: null });
const accountsOf = (donorId: string) => query<{ id: string }>("SELECT id FROM donor_accounts WHERE donor_id = $1", [donorId]);

describe("a verified Google identity", () => {
  it("registers, links by address, and removes a password nobody confirmed", async () => {
    // New address: a confirmed account, asked for the phone number before any record is made.
    const fresh = newEmail();
    const first = await googleSignIn(workspace(fresh, "Google Person"), ctx);
    expect(first.donor).toMatchObject({ email: fresh, fullName: "Google Person", hasPassword: false, google: true, state: "needs_phone", donorId: null });

    // An address staff already hold: linked to that record.
    const known = newEmail();
    const existing = await staffDonor(known, "Known Donor");
    const second = await googleSignIn(workspace(known.toUpperCase(), "Whatever Google Says"), ctx);
    expect(second.donor.donorId).toBe(existing.id);
    expect(second.donor.fullName).toBe("Known Donor");

    // Someone registered this address with their own password and name, and never confirmed it.
    const squatted = newEmail();
    await new DonorClient().post(`${P}/auth/register`, { fullName: "Squatter Chosen Name", email: squatted, password: "squatter password 12345" });
    await flushDonorBackground();
    const squatterLink = linkToken(outbox.findLast((m) => m.to === squatted));
    const owner = await googleSignIn(workspace(squatted, "True Owner"), ctx);
    expect(owner.donor.hasPassword).toBe(false);
    // Nothing the squatter chose survives: not the password, not the link, not the name.
    expect(owner.donor.fullName).toBe("True Owner");
    expect((await new DonorClient().post(`${P}/auth/login`, { email: squatted, password: "squatter password 12345" })).status).toBe(401);
    expect((await new DonorClient().post(`${P}/auth/verify-email`, { token: squatterLink, password: "squatter password 12345" })).status).toBe(422);

    // A confirmed password account keeps its password when Google is added.
    const { email, donor } = await registered();
    const sub = `g-${randomUUID()}`;
    const added = await googleSignIn(workspace(email, null, sub), ctx);
    expect(added.donor).toMatchObject({ donorId: donor.donorId, accountId: donor.accountId, hasPassword: true, google: true });
    // Later sign-ins find the account by Google's id, even if the address at Google changes.
    expect((await googleSignIn(workspace(newEmail(), null, sub), ctx)).donor.accountId).toBe(donor.accountId);
    setGoogleExchange(undefined);
  });

  it("is not trusted for an address Google does not run", async () => {
    // A Google account opened with a company or Yahoo address was checked once, long ago. It must
    // not open the donor record that goes with that address.
    const email = newEmail();
    const record = await staffDonor(email, "Record Holder");
    const stale = { sub: `g-${randomUUID()}`, email, name: "Former Owner", hostedDomain: null };
    await expect(googleSignIn(stale, ctx)).rejects.toMatchObject({ status: 403, slug: GOOGLE_ADDRESS_UNCONFIRMED });
    expect(await accountsOf(record.id)).toEqual([]);
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'DONOR_GOOGLE_REFUSED'")).length).toBeGreaterThan(0);

    // The same person can still register that address with a password, which emails a link to it.
    const { donor } = await registered(email);
    expect(donor.donorId).toBe(record.id);
    // And an identity that already belongs to an account keeps working, whatever Google says later.
    const sub = `g-${randomUUID()}`;
    const mine = await googleSignIn(workspace(newEmail(), "Has Account", sub), ctx);
    expect((await googleSignIn({ sub, email: newEmail(), name: null, hostedDomain: null }, ctx)).donor.accountId).toBe(mine.donor.accountId);
  });

  it("replaces a Google identity when the address has a new holder at Google, and ends everything the old one had", async () => {
    const { client, email, donor } = await registered();
    await googleSignIn(workspace(email), ctx);
    expect((await client.get(`${P}/me`)).status).toBe(200);

    const next = await googleSignIn(workspace(email), ctx);
    expect(next.donor).toMatchObject({ accountId: donor.accountId, hasPassword: false, google: true });
    // The earlier session and the earlier password no longer open the account.
    expect((await client.get(`${P}/me`)).status).toBe(401);
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD })).status).toBe(401);
    expect((await query("SELECT 1 FROM audit_log WHERE action = 'DONOR_GOOGLE_REPLACED' AND record_id = $1", [donor.accountId])).length).toBe(1);
  });

  it("leaves a deactivated account closed and untouched", async () => {
    const { email, donor } = await registered();
    await asOperator((db) => db.query("UPDATE app.donor_accounts SET is_active = false WHERE id = $1", [donor.accountId]));
    await expect(googleSignIn(workspace(email), ctx)).rejects.toMatchObject({ status: 401 });
    const [row] = await query<{ google_sub: string | null; has_password: boolean }>(
      "SELECT google_sub, password_hash IS NOT NULL AS has_password FROM donor_accounts WHERE id = $1",
      [donor.accountId],
    );
    expect(row).toEqual({ google_sub: null, has_password: true });

    // Registering the address again neither reopens nor replaces it, and sends nothing.
    outbox.length = 0;
    expect((await new DonorClient().post(`${P}/auth/register`, { fullName: "Back Again", email, password: "another long password 99" })).status).toBe(202);
    await flushDonorBackground();
    expect(outbox).toEqual([]);
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: "another long password 99" })).status).toBe(401);
  });
});

describe("one account per mailbox, however the donor signs in", () => {
  it("knows which addresses are the same inbox", () => {
    expect(canonicalEmail(" Ali.Khan+hope@GoogleMail.com ")).toBe("alikhan@gmail.com");
    expect(canonicalEmail("a.l.i.khan@gmail.com")).toBe("alikhan@gmail.com");
    // Other providers treat dots and "+" in their own way: only case and spaces are ignored.
    expect(canonicalEmail("Ali.Khan+hope@Outlook.com")).toBe("ali.khan+hope@outlook.com");
    expect(mailboxLookup("ali.khan@gmail.com").equals(mailboxLookup("alikhan+x@googlemail.com"))).toBe(true);
    expect(mailboxLookup("ali.khan@outlook.com").equals(mailboxLookup("alikhan@outlook.com"))).toBe(false);
  });

  it("gives a Gmail address one account under every spelling: password, Google, dots and +tags", async () => {
    const email = newGmail();
    const [local = ""] = email.split("@");
    const undotted = `${local.replace(/\./g, "")}@gmail.com`;
    const tagged = `${local}+hope@googlemail.com`;
    const { donor } = await registered(email);

    // Registering another spelling does not create a second account: the owner is told instead.
    outbox.length = 0;
    expect((await new DonorClient().post(`${P}/auth/register`, { fullName: "Second Try", email: tagged, password: "another long password 99" })).status).toBe(202);
    await flushDonorBackground();
    expect(outbox.map((m) => [m.to, m.subject.includes("already have a donor account")])).toEqual([[email, true]]);
    expect((await new DonorClient().post(`${P}/auth/login`, { email: tagged, password: "another long password 99" })).status).toBe(401);

    // Any spelling signs in to the one account.
    const other = await new DonorClient().post(`${P}/auth/login`, { email: undotted, password: PASSWORD });
    expect(other.status).toBe(200);
    expect(other.body.donor.accountId).toBe(donor.accountId);

    // Google reports the address without dots: the same account, now with both ways to sign in.
    const viaGoogle = await googleSignIn(gmail(undotted, "Amina Yusuf"), ctx);
    expect(viaGoogle.donor).toMatchObject({ accountId: donor.accountId, donorId: donor.donorId, hasPassword: true, google: true });
    expect(await accountsOf(donor.donorId)).toEqual([{ id: donor.accountId }]);
  });

  it("keeps one account when a donor starts with Google and later wants a password", async () => {
    const email = newGmail();
    const first = await googleSignIn(gmail(email, "Google First"), ctx);
    expect(first.donor).toMatchObject({ hasPassword: false, google: true });

    // "Create an account" with the same address: no second account, and no password set by it.
    outbox.length = 0;
    expect((await new DonorClient().post(`${P}/auth/register`, { fullName: "Google First", email, password: PASSWORD })).status).toBe(202);
    await flushDonorBackground();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.text).toContain("Continue with Google");
    expect(outbox[0]?.text).not.toContain("token=");
    expect((await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD })).status).toBe(401);

    // The emailed reset link is how a Google account gets its password.
    outbox.length = 0;
    await new DonorClient().post(`${P}/auth/forgot-password`, { email });
    await flushDonorBackground();
    expect((await new DonorClient().post(`${P}/auth/reset-password`, { token: linkToken(outbox[0]), password: PASSWORD })).status).toBe(204);
    const withPassword = await new DonorClient().post(`${P}/auth/login`, { email, password: PASSWORD });
    expect(withPassword.status).toBe(200);
    expect(withPassword.body.donor).toMatchObject({ accountId: first.donor.accountId, hasPassword: true, google: true });
    expect(first.donor.donorId).toBeNull();
    expect(await query("SELECT id FROM donor_accounts WHERE mailbox_hash = $1", [mailboxLookup(email)])).toEqual([{ id: first.donor.accountId }]);
  });

  it("refuses a second account for a mailbox in the database itself", async () => {
    const email = newGmail();
    const { donor } = await registered(email);
    // What a bug or a race in the API would attempt: the unique index is the last line.
    await expect(
      query(
        `INSERT INTO donor_accounts (full_name, email_enc, email_hash, mailbox_hash, google_sub, email_verified_at)
         SELECT 'Duplicate', email_enc, sha256(random()::text::bytea), mailbox_hash, $2, now() FROM donor_accounts WHERE id = $1`,
        [donor.accountId, `g-${randomUUID()}`],
      ),
    ).rejects.toMatchObject({ code: "23505", constraint: "donor_accounts_mailbox_hash_uq" });
  });

  it("does not let a password reset confirm an address nobody confirmed", async () => {
    const email = newEmail();
    await new DonorClient().post(`${P}/auth/register`, { fullName: "Squatter Chosen Name", email, password: "squatter password 12345" });
    await flushDonorBackground();
    outbox.length = 0;
    expect((await new DonorClient().post(`${P}/auth/forgot-password`, { email })).status).toBe(202);
    await flushDonorBackground();
    // The owner is pointed to registration; no reset link exists for the unconfirmed account.
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.subject).toContain("Finish creating your donor account");
    expect(outbox[0]?.text).not.toContain("token=");
    expect((await query("SELECT 1 FROM donor_email_tokens t JOIN donor_accounts a ON a.id = t.account_id WHERE t.purpose = 'reset' AND a.full_name = 'Squatter Chosen Name'")).length).toBe(0);

    // Registering again replaces what the squatter typed.
    const { donor } = await registered(email, "Real Owner");
    expect(donor.fullName).toBe("Real Owner");
  });
});
