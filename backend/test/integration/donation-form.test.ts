/** The public donation form, donor submissions and payment proofs (migrations 0062–0064). */
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { COOKIE_DONOR_CSRF, CSRF_HEADER, type Donation, type DonationProofList, type DonationSubmission, type Donor, type FormPhoneResult, type ImagePresigned, type Paginated } from "@hope/shared";
import { setStorage } from "../../src/lib/storage";
import { setScanner } from "../../src/lib/virus-scan";
import { greetingName } from "../../src/modules/donation-form/public";
import { invalidateCatalog } from "../../src/modules/lookups/catalog";
import { purgeRejectedSubmissions } from "../../src/modules/donation-form/submissions";
import { Client, PASSWORD, asOperator, clientFor, memoryStorage, problem, query, slug, uniquePhone, type TestUser } from "../helpers";

// Project managers are on own records in this file, so that one stands for "the owner" and another for
// "someone else"; one test puts back their real setting (shared, migration 0066). Finance sees all.
const { storage, objects } = memoryStorage();
let pm: Client;
let pmUser: TestUser;
let otherPm: Client;
let finance: Client;
let viewer: Client;
let superAdmin: Client;
let token: string;

const F = "/v1/donation-form";
const S = "/v1/donation-submissions";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n");
const jpeg = () => sharp({ create: { width: 900, height: 1600, channels: 3, background: "teal" } }).withExif({ IFD0: { Copyright: "PRIVATE-EXIF-MARKER" } }).jpeg().toBuffer();
const tokenOf = (res: { body: { link: { url: string } } }) => res.body.link.url.split("/").pop() as string;
const anyone = () => new Client();

async function projectManagersSee(scope: "own" | "role"): Promise<void> {
  await asOperator((db) => db.query("UPDATE app.roles SET data_scope = $1 WHERE code = 'project_manager'", [scope]));
  invalidateCatalog();
}

beforeAll(async () => {
  await projectManagersSee("own");
  setStorage(storage);
  ({ client: pm, user: pmUser } = await clientFor("project_manager"));
  ({ client: otherPm } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  ({ client: viewer } = await clientFor("viewer"));
  ({ client: superAdmin } = await clientFor("super_admin"));
  token = tokenOf(await pm.post("/v1/donation-form-link"));
});

async function upload(body: Buffer = PDF, mimeType = "application/pdf", link = token): Promise<string> {
  const res = await anyone().post(`${F}/proof-uploads`, { token: link, mimeType, bytes: body.length });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const { key } = res.body as ImagePresigned;
  await storage.put(key, body, mimeType);
  return key;
}
const form = async (extra: Record<string, unknown> = {}) => ({
  token,
  phone: uniquePhone(),
  donor: { fullName: "Ayesha Siddiqa", gender: "female", city: "Lahore", country: "PK" },
  amount: "5000",
  paymentMode: "full",
  payment: { method: "bank_transfer", amount: "5000", paymentDate: "2026-12-20", transactionRef: randomUUID() },
  proofKey: await upload(),
  ...extra,
});
const send = (body: unknown, key = randomUUID(), client = anyone()) => client.post(`${F}/submissions`, body, { "Idempotency-Key": key });
async function submission(extra: Record<string, unknown> = {}): Promise<DonationSubmission> {
  const body = await form(extra);
  const res = await send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect(res.body).toEqual({ received: true });
  const list = (await pm.get(`${S}?limit=100`)).body as Paginated<DonationSubmission>;
  const found = list.data.find((s) => s.donor.phone === body.phone && s.payment.transactionRef === ((body.payment as { transactionRef?: string }).transactionRef ?? null));
  if (!found) throw new Error("submission not listed");
  return found;
}
const counts = async () =>
  (await query<{ donors: number; donations: number; payments: number }>(
    "SELECT (SELECT count(*) FROM donors)::int AS donors, (SELECT count(*) FROM donations)::int AS donations, (SELECT count(*) FROM payments)::int AS payments",
  ))[0];

describe("a staff member's link", () => {
  it("is shown again, replaced and switched off by its owner; an old link stops working", async () => {
    const first = tokenOf(await otherPm.post("/v1/donation-form-link"));
    const shown = await otherPm.get("/v1/donation-form-link");
    expect(shown.body.link.url).toBe(`http://localhost:3200/give/${first}`);
    expect((await anyone().post(`${F}/open`, { token: first })).status).toBe(200);

    const second = tokenOf(await otherPm.post("/v1/donation-form-link"));
    expect(second).not.toBe(first);
    const old = await anyone().post(`${F}/open`, { token: first });
    expect([old.status, slug(old)]).toEqual([404, "donation-form-closed"]);

    expect((await otherPm.post("/v1/donation-form-link/close")).body).toEqual({ link: null });
    expect((await otherPm.get("/v1/donation-form-link")).body).toEqual({ link: null });
    for (const [path, extra] of [["open", {}], ["phone", { phone: "0300 1234567" }], ["proof-uploads", { mimeType: "application/pdf", bytes: 10 }]] as const) {
      expect((await anyone().post(`${F}/${path}`, { token: second, ...extra })).status, path).toBe(404);
    }
    expect((await send(await form({ token: second }))).status).toBe(404);
    expect((await pm.get("/v1/donation-form-link")).body.link.url).toContain(token);
  });

  it("two clicks at once leave one working link", async () => {
    const { client } = await clientFor("project_manager");
    const both = await Promise.all([client.post("/v1/donation-form-link"), client.post("/v1/donation-form-link")]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    const open = await Promise.all(both.map((r) => anyone().post(`${F}/open`, { token: tokenOf(r) })));
    expect(open.map((r) => r.status).sort()).toEqual([200, 404]);
  });

  it("stops with its owner's account, and with their permission to record donations", async () => {
    const { client, user } = await clientFor("project_manager");
    const link = tokenOf(await client.post("/v1/donation-form-link"));
    const opens = async () => (await anyone().post(`${F}/open`, { token: link })).status;
    expect(await opens()).toBe(200);
    await asOperator((db) => db.query("UPDATE app.users SET role = 'viewer' WHERE id = $1", [user.id]));
    expect(await opens()).toBe(404);
    await asOperator((db) => db.query("UPDATE app.users SET role = 'project_manager', is_active = false WHERE id = $1", [user.id]));
    expect(await opens()).toBe(404);
  });

  it("is only for staff who record donors and donations, and never stored readable", async () => {
    for (const res of [await viewer.get("/v1/donation-form-link"), await viewer.post("/v1/donation-form-link"), await viewer.get(S)]) expect(res.status).toBe(403);
    expect((await anyone().get("/v1/donation-form-link")).status).toBe(401);
    const rows = await query<{ text: string }>("SELECT to_jsonb(l)::text AS text FROM donation_form_links l");
    const history = await query<{ text: string }>("SELECT new_data::text AS text FROM audit_log WHERE table_name = 'donation_form_links'");
    expect(JSON.stringify([rows, history])).not.toContain(token);
  });

  it("offers the lists and nothing about staff or donors", async () => {
    const res = await anyone().post(`${F}/open`, { token });
    expect(Object.keys(res.body).sort()).toEqual(["genders", "paymentMethods", "paymentModes", "projectNames", "projectTypes"]);
    expect(res.body.paymentMethods.length).toBeGreaterThan(0);
    expect(res.body.projectTypes.every((t: { projectCode: string | null }) => t.projectCode !== null)).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(pmUser.email);
  });
});

describe("the phone check", () => {
  it("hides the end of the name", () => {
    expect(["Ahmed Khan", "Ahmed Raza Khan", "Ahmed", "  sana   malik ", "Al"].map(greetingName)).toEqual(["Ahmed K.", "Ahmed K.", "Ah…", "sana M.", "Al…"]);
  });

  it("finds a donor however the number is typed, and never answers the full name or anything else", async () => {
    const digits = uniquePhone().replace(/\D/g, "").slice(2);
    await finance.post("/v1/donors", { fullName: "Bilal Ahmed Qureshi", phone: `0${digits}` });
    const caller = anyone();
    for (const phone of [`0${digits}`, digits, `+92 ${digits}`, `0092${digits}`, `92-${digits}`, `+92 (${digits.slice(0, 3)}) ${digits.slice(3)}`]) {
      const res = await caller.post(`${F}/phone`, { token, phone });
      expect(res.body as FormPhoneResult, phone).toEqual({ registered: true, greetingName: "Bilal Q." });
    }
    expect((await caller.post(`${F}/phone`, { token, phone: uniquePhone() })).body).toEqual({ registered: false, greetingName: null });
    expect((await caller.post(`${F}/phone`, { token, phone: "abc" })).status).toBe(422);
  });

  it("does not greet anyone when old records with different names share the number", async () => {
    const phone = uniquePhone();
    const a = (await finance.post("/v1/donors", { fullName: "Shared One", phone })).body as Donor;
    const b = (await finance.post("/v1/donors", { fullName: "Other Person", phone: uniquePhone() })).body as Donor;
    await asOperator((db) =>
      db.query("UPDATE app.donors SET phone_shared_before_rule = true, phone_hash = (SELECT phone_hash FROM app.donors WHERE id = $1), phone_enc = (SELECT phone_enc FROM app.donors WHERE id = $1) WHERE id IN ($1, $2)", [a.id, b.id]),
    );
    expect((await anyone().post(`${F}/phone`, { token, phone })).body).toEqual({ registered: true, greetingName: null });

    // Staff choose which of them sent the form.
    const sub = await submission({ phone, donor: undefined });
    expect(sub.matches.map((m) => m.donorId).sort()).toEqual([a.id, b.id].sort());
    const res = await pm.post(`${S}/${sub.id}/accept`);
    expect([res.status, slug(res)]).toEqual([409, "donor-choice-needed"]);
    expect((await pm.post(`${S}/${sub.id}/accept`, { donorId: randomUUID() })).status).toBe(422);
    expect((await pm.post(`${S}/${sub.id}/accept`, { donorId: b.id })).body.recorded.donorId).toBe(b.id);
  });

  it("is limited per address", async () => {
    const caller = anyone();
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) statuses.push((await caller.post(`${F}/phone`, { token, phone: uniquePhone() })).status);
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe("sending the form", () => {
  it("records no donor, donation or payment, and keeps contacts encrypted", async () => {
    const before = await counts();
    const phone = "+92 345 9871234";
    const sub = await submission({ phone, donor: { fullName: "Hidden Contact", email: "hidden.contact@example.org" } });
    expect(await counts()).toEqual(before);
    expect(sub).toMatchObject({ status: "pending", matches: [], recorded: null, proofKind: "pdf", representative: "Test project_manager", donor: { fullName: "Hidden Contact", phone, email: "hidden.contact@example.org" } });
    const text = JSON.stringify([
      await query("SELECT to_jsonb(s)::text AS text FROM donation_submissions s WHERE id = $1", [sub.id]),
      await query("SELECT new_data::text AS text FROM audit_log WHERE record_id = $1", [sub.id]),
    ]);
    expect(text).not.toContain("9871234");
    expect(text).not.toContain("hidden.contact");
    // The audit log is kept for good and submissions are not: it holds nothing the donor typed about themselves.
    const history = await query<{ text: string }>("SELECT new_data::text AS text FROM audit_log WHERE record_id = $1 AND action = 'INSERT'", [sub.id]);
    expect(history).toHaveLength(1);
    expect(history[0]?.text).toContain('"amount"');
    expect(history[0]?.text).not.toMatch(/Hidden|phone|email|transaction_ref/);
  });

  it("asks a new donor for their name, and a registered one for nothing", async () => {
    const res = await send(await form({ donor: undefined }));
    expect(res.status).toBe(422);
    expect(problem(res).errors?.[0]?.path).toBe("donor.fullName");
    const phone = uniquePhone();
    await finance.post("/v1/donors", { fullName: "Known Donor", phone });
    expect((await submission({ phone, donor: undefined })).matches).toMatchObject([{ fullName: "Known Donor", by: "phone" }]);
  });

  it("needs a proof, uploaded through the same link", async () => {
    const foreign = `quarantine/proofs/${randomUUID()}/${randomUUID()}`;
    await storage.put(foreign, PDF, "application/pdf");
    const staffKey = ((await pm.post("/v1/donation-proof-uploads", { mimeType: "application/pdf", bytes: 10 })).body as ImagePresigned).key;
    for (const proofKey of [undefined, foreign, staffKey, "proofs/x.pdf"]) {
      const res = await send(await form({ proofKey }));
      expect(res.status, String(proofKey)).toBe(422);
      expect(problem(res).errors?.[0]?.path).toBe("proofKey");
    }
  });

  it("refuses files that are not what they say, and PDFs with scripts or attachments", async () => {
    const bad: [string, Buffer][] = [
      ["html", Buffer.from("<html><script>alert(1)</script></html>")],
      ["cut off", Buffer.from("%PDF-1.4\n1 0 obj")],
      ["script", Buffer.from("%PDF-1.4\n<< /S /JavaScript /JS (app.alert(1)) >>\n%%EOF")],
      ["launch", Buffer.from("%PDF-1.4\n<< /S /Launch >>\n%%EOF")],
      ["attachment", Buffer.from("%PDF-1.4\n<< /Type /EmbeddedFile >>\n%%EOF")],
      ["broken image", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40)])],
    ];
    const published = () => [...objects.keys()].filter((k) => k.startsWith("proofs/")).length;
    const before = published();
    for (const [name, body] of bad) {
      const res = await send(await form({ proofKey: await upload(body) }));
      expect(res.status, name).toBe(422);
      expect(problem(res).errors?.[0]?.path, name).toBe("proofKey");
    }
    expect(published()).toBe(before);
    for (const body of [{ mimeType: "text/html", bytes: 10 }, { mimeType: "application/pdf", bytes: 10 * 1024 * 1024 + 1 }]) {
      expect((await anyone().post(`${F}/proof-uploads`, { token, ...body })).status).toBe(422);
    }
  });

  it("applies the donation form's money rules", async () => {
    const payment = { method: "bank_transfer", amount: "5000", paymentDate: "2026-12-20" };
    const ref = { transactionRef: "MONEY-RULES-1" };
    const cases: [Record<string, unknown>, string][] = [
      [{ amount: "0" }, "amount"],
      [{ paymentMode: undefined }, "paymentMode"],
      [{ paymentMode: "installment" }, "paymentMode"],
      [{ payment: { ...payment, ...ref, amount: "4000" } }, "paymentMode"],
      [{ paymentMode: "installment", payment: { ...payment, ...ref, amount: "6000" } }, "paymentMode"],
      [{ payment: { ...payment, ...ref, method: "no_such_method" } }, "payment.method"],
      [{ payment: { ...payment, ...ref, paymentDate: "2099-01-01" } }, "payment.paymentDate"],
      [{ projectNameCode: "no_such_project" }, "projectNameCode"],
      [{ payment }, "payment.transactionRef"],
      [{ payment: { ...payment, transactionRef: " - 1 " } }, "payment.transactionRef"],
    ];
    for (const [extra, path] of cases) {
      const res = await send(await form(extra));
      expect(res.status, path).toBe(422);
      expect(problem(res).errors?.map((e) => e.path), path).toContain(path);
    }
  });

  it("sent twice is received once, also when both arrive together; its key takes no other form", async () => {
    const key = randomUUID();
    const body = await form();
    expect((await send(body, key)).status).toBe(201);
    expect((await send(body, key)).status).toBe(200);
    const other = await send({ ...body, amount: "1", payment: { ...body.payment, amount: "1" } }, key);
    expect([other.status, slug(other)]).toEqual([409, "idempotency-key-reused"]);
    const together = randomUUID();
    const second = await form();
    const results = await Promise.all([send(second, together), send(second, together)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const [row] = await query<{ n: number }>("SELECT count(*)::int AS n FROM donation_submissions WHERE idempotency_key IN ($1, $2)", [key, together]);
    expect(row?.n).toBe(2);
  });

  it("takes one reference number once, however it is typed, also when both arrive together", async () => {
    const pay = (transactionRef: string, extra: Record<string, unknown> = {}) => ({ method: "bank_transfer", amount: "5000", paymentDate: "2026-12-20", transactionRef, ...extra });
    const number = `FT ${randomUUID().slice(0, 13)}`;
    const first = await submission({ payment: pay(number) });
    const methods = (await anyone().post(`${F}/open`, { token })).body.paymentMethods as { code: string }[];
    const otherMethod = methods.find((m) => m.code !== "bank_transfer")?.code as string;
    const variants = [pay(number), pay(number.toLowerCase().replace(/[ -]/g, "")), pay(` ${number.replace(/-/g, " ")} `), pay(number, { method: otherMethod }), pay(number, { amount: "300" })];
    const refused = async (payment: ReturnType<typeof pay>) => {
      const res = await send(await form({ payment, amount: payment.amount }));
      return [res.status, res.status === 409 ? slug(res) : "", res.status === 409 ? problem(res).errors?.[0]?.path : ""];
    };
    for (const v of variants) expect(await refused(v), JSON.stringify(v)).toEqual([409, "reference-already-used", "payment.transactionRef"]);
    // Another bank and another amount: a different payment that happens to have the same number.
    expect((await send(await form({ payment: pay(number, { method: otherMethod, amount: "77" }), amount: "77" }))).status).toBe(201);

    // Still taken once accepted; free again after a rejection.
    expect((await pm.post(`${S}/${first.id}/accept`)).status).toBe(200);
    expect((await refused(pay(number)))[0]).toBe(409);
    const wrong = await submission({ payment: pay(`${number}-B`) });
    await pm.post(`${S}/${wrong.id}/reject`);
    expect((await send(await form({ payment: pay(`${number}-B`) }))).status).toBe(201);

    const [a, b] = [await form({ payment: pay(`${number}-C`) }), await form({ payment: pay(`${number}-C`) })];
    expect((await Promise.all([send(a), send(b)])).map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("is refused from another site", async () => {
    const elsewhere = anyone();
    elsewhere.origin = "https://evil.example";
    expect((await send(await form(), randomUUID(), elsewhere)).status).toBe(403);
  });
});

describe("staff decide", () => {
  it("accepting records donor, donation, payment and proof together, for the link's owner", async () => {
    const sub = await submission({ purpose: "Water pump", beneficiaryName: "My father" });
    const res = await finance.post(`${S}/${sub.id}/accept`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const accepted = res.body as DonationSubmission;
    expect(accepted).toMatchObject({ status: "accepted", matches: [], decidedByName: "Test finance", recorded: { donorName: "Ayesha Siddiqa" } });
    // The project manager sees only their own records, and these are theirs.
    const donation = (await pm.get(`/v1/donations/${accepted.recorded?.donationId}`)).body as Donation & { payments: unknown[] };
    expect(donation).toMatchObject({ amount: "5000.00", amountPaid: "5000.00", status: "paid", paymentMode: "full", donationDate: "2026-12-20", purpose: "Water pump", beneficiaryName: "My father", proofCount: 1, recordedBy: "Test project_manager" });
    expect(donation.payments).toHaveLength(1);
    expect((await pm.get(`/v1/donors/${accepted.recorded?.donorId}`)).body).toMatchObject({ mine: true, city: "Lahore", country: "PK", gender: "female" });
    expect((await otherPm.get(`/v1/donations/${donation.id}/proofs`)).status).toBe(404);
    for (const path of ["accept", "reject"]) expect((await pm.post(`${S}/${sub.id}/${path}`)).status).toBe(409);
  });

  it("never adds a donor twice: a donor registered after the form was sent is used", async () => {
    const digits = uniquePhone().replace(/\D/g, "").slice(2);
    const first = await submission({ phone: `0${digits}` });
    const second = await submission({ phone: `+92 ${digits}` });
    const a = (await pm.post(`${S}/${first.id}/accept`)).body as DonationSubmission;
    expect((await pm.get(`${S}/${second.id}`)).body.matches).toMatchObject([{ donorId: a.recorded?.donorId, by: "phone" }]);
    const b = (await pm.post(`${S}/${second.id}/accept`)).body as DonationSubmission;
    expect(b.recorded?.donorId).toBe(a.recorded?.donorId);
    expect(b.recorded?.donationId).not.toBe(a.recorded?.donationId);
  });

  it("two forms for one new number accepted at the same moment give one donor", async () => {
    const phone = uniquePhone();
    const [x, y] = [await submission({ phone }), await submission({ phone })];
    const both = await Promise.all([pm.post(`${S}/${x.id}/accept`), finance.post(`${S}/${y.id}/accept`)]);
    // The loser of the race is told the number is taken; accepting again uses the donor.
    for (const [i, r] of both.entries()) if (r.status !== 200) expect((await pm.post(`${S}/${[x, y][i]?.id}/accept`)).status).toBe(200);
    const ids = await Promise.all([x, y].map(async (s) => (await pm.get(`${S}/${s.id}`)).body.recorded.donorId as string));
    expect(ids[0]).toBe(ids[1]);
  });

  it("asks when only the email address is known", async () => {
    const email = `${randomUUID()}@example.org`;
    const existing = (await finance.post("/v1/donors", { fullName: "Same Email", phone: uniquePhone(), email })).body as Donor;
    const donor = { fullName: "Email Sharer", email };
    const [one, two] = [await submission({ donor }), await submission({ donor })];
    expect(one.matches).toMatchObject([{ donorId: existing.id, by: "email" }]);
    const res = await pm.post(`${S}/${one.id}/accept`);
    expect([res.status, slug(res)]).toEqual([409, "donor-choice-needed"]);
    expect((await pm.post(`${S}/${one.id}/accept`, { donorId: existing.id })).body.recorded.donorId).toBe(existing.id);
    const added = (await pm.post(`${S}/${two.id}/accept`, { withoutEmail: true })).body as DonationSubmission;
    expect(added.recorded?.donorName).toBe("Email Sharer");
    expect((await pm.get(`/v1/donors/${added.recorded?.donorId}`)).body.email).toBeNull();
  });

  it("asks about a likely duplicate, and a used Transaction ID records nothing at all", async () => {
    const phone = uniquePhone();
    const transactionRef = randomUUID();
    const payment = { method: "bank_transfer", amount: "5000", paymentDate: "2026-12-20", transactionRef };
    expect((await pm.post(`${S}/${(await submission({ phone, payment })).id}/accept`)).status).toBe(200);
    const again = await submission({ phone, payment: { ...payment, transactionRef: randomUUID() } });
    const asked = await pm.post(`${S}/${again.id}/accept`, { warnIfDuplicate: true });
    expect([asked.status, slug(asked)]).toEqual([409, "possible-duplicate"]);

    // A colleague records the same payment by hand while the form waits.
    const late = await submission();
    const other = (await finance.post("/v1/donors", { fullName: "By Hand", phone: uniquePhone() })).body as Donor;
    const byHand = await finance.post(
      "/v1/donations",
      { donorId: other.id, donationDate: "2026-12-20", amount: "5000", payment: { method: "bank_transfer", amount: "5000", paymentDate: "2026-12-20", transactionRef: late.payment.transactionRef } },
      { "Idempotency-Key": randomUUID() },
    );
    expect(byHand.status).toBe(201);
    const warned = await pm.post(`${S}/${late.id}/accept`, { warnIfDuplicate: true });
    expect([warned.status, slug(warned)]).toEqual([409, "possible-duplicate"]);
    expect(problem(warned).detail).toContain(`Record No ${byHand.body.recordNo}`);
    const reuse = late;
    const before = await counts();
    expect((await pm.post(`${S}/${reuse.id}/accept`)).status).toBe(409);
    expect(await counts()).toEqual(before);
    expect((await pm.get(`${S}/${reuse.id}`)).body.status).toBe("pending");
  });

  it("rejecting records nothing and keeps the note", async () => {
    const sub = await submission();
    const before = await counts();
    const res = await pm.post(`${S}/${sub.id}/reject`, { note: "No such transfer" });
    expect(res.body).toMatchObject({ status: "rejected", decisionNote: "No such transfer", recorded: null });
    expect(await counts()).toEqual(before);
    expect((await pm.post(`${S}/${sub.id}/accept`)).status).toBe(409);
    const ids = async (status: string) => ((await pm.get(`${S}?limit=100&status=${status}`)).body as Paginated<DonationSubmission>).data.map((s) => s.id);
    expect(await ids("pending")).not.toContain(sub.id);
    expect(await ids("rejected")).toContain(sub.id);
  });

  it("only the link's owner, and roles that see all records, see or decide a submission", async () => {
    const sub = await submission();
    for (const res of [await otherPm.get(`${S}/${sub.id}`), await otherPm.get(`${S}/${sub.id}/proof/file`), await otherPm.post(`${S}/${sub.id}/accept`), await otherPm.post(`${S}/${sub.id}/reject`)]) {
      expect(res.status).toBe(404);
    }
    expect(((await otherPm.get(`${S}?status=all`)).body as Paginated<DonationSubmission>).data).toEqual([]);
    for (const res of [await viewer.get(`${S}/${sub.id}`), await viewer.post(`${S}/${sub.id}/accept`)]) expect(res.status).toBe(403);
    expect((await anyone().get(`${S}/${sub.id}`)).status).toBe(401);
    expect((await finance.get(`${S}/${sub.id}`)).status).toBe(200);
  });

  it("project managers see, are told of and decide each other's submissions when they share records", async () => {
    const sub = await submission({ donor: { fullName: "Shared Submission" } });
    await projectManagersSee("role");
    try {
      expect((await otherPm.get(`${S}/${sub.id}`)).status).toBe(200);
      const bell = (await otherPm.get("/v1/notifications?limit=50")).body.data as { href: string }[];
      expect(bell.some((n) => n.href === `/donations/submissions/${sub.id}`)).toBe(true);
      const accepted = await otherPm.post(`${S}/${sub.id}/accept`);
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
      // Whoever decides, the records belong to the link's owner.
      const donation = (await pm.get(`/v1/donations/${accepted.body.recorded.donationId}`)).body as Donation;
      expect(donation).toMatchObject({ recordedBy: "Test project_manager", amount: "5000.00" });
      const [row] = await query<{ created_by: string }>("SELECT created_by FROM donations WHERE id = $1", [donation.id]);
      expect(row?.created_by).toBe(pmUser.id);
    } finally {
      await projectManagersSee("own");
    }
  });

  it("accepting needs the permission to record payments", async () => {
    const sub = await submission();
    const role = "SELECT 'project_manager', 'payments:write'";
    await asOperator((db) => db.query("DELETE FROM app.role_permissions WHERE role_code = 'project_manager' AND permission = 'payments:write'"));
    invalidateCatalog();
    try {
      expect((await pm.get(`${S}/${sub.id}`)).status).toBe(200);
      expect((await pm.post(`${S}/${sub.id}/accept`)).status).toBe(403);
    } finally {
      await asOperator((db) => db.query(`INSERT INTO app.role_permissions (role_code, permission) ${role}`));
      invalidateCatalog();
    }
  });

  it("tells the link's owner, not other staff who see only their own records", async () => {
    const sub = await submission({ donor: { fullName: "Notified Donor" } });
    const mine = (await pm.get("/v1/notifications?limit=50")).body.data as { kind: string; href: string; subject: string; amount: string }[];
    expect(mine.find((n) => n.href === `/donations/submissions/${sub.id}`)).toMatchObject({ kind: "donation_submitted", subject: "Notified Donor", amount: "5000" });
    const theirs = (await otherPm.get("/v1/notifications?limit=50")).body.data as { kind: string }[];
    expect(theirs.some((n) => n.kind === "donation_submitted")).toBe(false);
    const all = (await superAdmin.get("/v1/notifications?limit=50")).body.data as { href: string }[];
    expect(all.some((n) => n.href === `/donations/submissions/${sub.id}`)).toBe(true);
  });
});

describe("payment proofs on donations", () => {
  const D = "/v1/donations";
  async function staffUpload(client: Client, body: Buffer, mimeType: string): Promise<string> {
    const res = await client.post("/v1/donation-proof-uploads", { mimeType, bytes: body.length });
    expect(res.status).toBe(201);
    await storage.put(res.body.key as string, body, mimeType);
    return res.body.key as string;
  }
  async function donate(client: Client, extra: Record<string, unknown> = {}, key = randomUUID()) {
    const donor = (await client.post("/v1/donors", { fullName: "Proof Donor", phone: uniquePhone() })).body as Donor;
    const body = { donorId: donor.id, donationDate: "2026-12-20", amount: "700", ...extra };
    return { body: body as typeof body & { proofKey?: string }, key, res: await client.post(D, body, { "Idempotency-Key": key }) };
  }

  it("a new donation takes an optional image or PDF; the list says it has one; the file is served", async () => {
    expect((await donate(pm)).res.body.proofCount).toBe(0);
    const image = await donate(pm, { proofKey: await staffUpload(pm, await jpeg(), "image/jpeg") });
    expect(image.res.status, JSON.stringify(image.res.body)).toBe(201);
    expect(image.res.body.proofCount).toBe(1);
    expect(objects.has(image.body.proofKey as string)).toBe(false);
    const listed = ((await pm.get(`${D}?limit=50`)).body as Paginated<Donation>).data.find((d) => d.id === image.res.body.id);
    expect(listed?.proofCount).toBe(1);

    const { data } = (await pm.get(`${D}/${image.res.body.id}/proofs`)).body as DonationProofList;
    expect(data).toMatchObject([{ kind: "image", sentByDonor: false }]);
    const file = await pm.get(`${D}/${image.res.body.id}/proofs/${data[0]?.id}/file`);
    expect(file.headers["content-type"]).toBe("image/webp");
    expect((file.body as Buffer).includes("PRIVATE-EXIF-MARKER")).toBe(false);
    const visits = await query("SELECT 1 FROM audit_log WHERE table_name = 'donation_proofs' AND record_id = $1 AND action = 'VIEW'", [data[0]?.id]);
    expect(visits).toHaveLength(1);

    // Sent again, the form answers with the same donation although its upload is gone.
    const again = await pm.post(D, image.body, { "Idempotency-Key": image.key });
    expect([again.status, again.body.id, again.body.proofCount]).toEqual([200, image.res.body.id, 1]);
  });

  it("a donation refused for another reason keeps the upload, and publishes nothing", async () => {
    const proofKey = await staffUpload(pm, PDF, "application/pdf");
    const published = () => [...objects.keys()].filter((k) => k.startsWith("proofs/")).length;
    const before = published();
    const refused = await donate(pm, { proofKey, paymentMode: "full" });
    expect(refused.res.status).toBe(422);
    expect([published(), objects.has(proofKey)]).toEqual([before, true]);
    expect((await donate(pm, { proofKey })).res.status).toBe(201);
  });

  it("can be added later and shown as a PDF; removing needs the permission to remove records", async () => {
    const id = (await donate(pm)).res.body.id as string;
    const attach = async (client: Client) => client.post(`${D}/${id}/proofs`, { key: await staffUpload(client, PDF, "application/pdf") });
    const added = await attach(pm);
    expect(added.status).toBe(201);
    const proof = (added.body as DonationProofList).data[0];
    expect(proof?.kind).toBe("pdf");
    const url = `${D}/${id}/proofs/${proof?.id}`;
    const file = await pm.get(`${url}/file`);
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(file.headers["content-disposition"]).toBe('inline; filename="payment-proof.pdf"');
    expect((file.body as Buffer).equals(PDF)).toBe(true);

    for (const res of [await otherPm.get(`${D}/${id}/proofs`), await otherPm.get(`${url}/file`), await attach(otherPm)]) expect(res.status).toBe(404);
    expect((await anyone().get(`${url}/file`)).status).toBe(401);
    expect((await viewer.post(`${D}/${id}/proofs`, { key: `quarantine/proofs/staff/${randomUUID()}` })).status).toBe(403);
    expect((await pm.delete(url)).status).toBe(403);
    const other = (await donate(superAdmin)).res.body.id as string;
    expect((await superAdmin.delete(`${D}/${other}/proofs/${proof?.id}`)).status).toBe(404);
    expect((await superAdmin.delete(url)).status).toBe(204);
    expect((await pm.get(`${D}/${id}/proofs`)).body).toEqual({ data: [] });
    expect((await pm.get(`${url}/file`)).status).toBe(404);
  });

  it("holds at most ten", async () => {
    const id = (await donate(pm)).res.body.id as string;
    let last = 0;
    for (let i = 0; i < 11; i += 1) last = (await pm.post(`${D}/${id}/proofs`, { key: await staffUpload(pm, PDF, "application/pdf") })).status;
    expect(last).toBe(422);
    expect(((await pm.get(`${D}/${id}/proofs`)).body as DonationProofList).data).toHaveLength(10);
  });

  it("donors do not see proofs", async () => {
    const { res } = await donate(pm, { proofKey: await staffUpload(pm, PDF, "application/pdf") });
    const { donorId, donorCode, id } = res.body as Donation;
    const { code } = (await pm.post(`/v1/donors/${donorId}/portal-access/code`)).body as { code: string };
    const donor = anyone();
    const signedIn = await donor.post("/v1/donor-portal/auth/setup", { donorCode, code, password: PASSWORD, confirmPassword: PASSWORD });
    expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200);
    const [list, detail] = [await donor.get("/v1/donor-portal/donations"), await donor.get(`/v1/donor-portal/donations/${id}`)];
    expect([list.status, detail.status, detail.body.id]).toEqual([200, 200, id]);
    expect(JSON.stringify([list.body, detail.body])).not.toMatch(/proof/i);
    // A donor's session opens no staff route.
    expect((await donor.get(`${D}/${id}/proofs`)).status).toBe(401);
  });
});

describe("a donation sent from the donor portal", () => {
  const P = "/v1/donor-portal";
  class DonorClient extends Client {
    write(path: string, body?: unknown, headers: Record<string, string> = {}) {
      const csrf = this.cookies.get(COOKIE_DONOR_CSRF);
      return this.post(path, body, { ...(csrf ? { [CSRF_HEADER]: csrf } : {}), ...headers });
    }
  }
  /** A donor added by `staff`, signed in to their own account. */
  async function portalDonor(staff: Client): Promise<{ donor: Donor; client: DonorClient }> {
    const donor = (await staff.post("/v1/donors", { fullName: "Portal Donor", phone: uniquePhone() })).body as Donor;
    const { code } = (await staff.post(`/v1/donors/${donor.id}/portal-access/code`)).body as { code: string };
    const client = new DonorClient();
    const res = await client.post(`${P}/auth/setup`, { donorCode: donor.donorCode, code, password: PASSWORD, confirmPassword: PASSWORD });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return { donor, client };
  }
  async function portalForm(client: DonorClient, extra: Record<string, unknown> = {}) {
    const res = await client.write(`${P}/donation-form/proof-uploads`, { mimeType: "application/pdf", bytes: PDF.length });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await storage.put(res.body.key as string, PDF, "application/pdf");
    return { amount: "900", paymentMode: "full", payment: { method: "bank_transfer", amount: "900", paymentDate: "2026-12-20", transactionRef: randomUUID() }, proofKey: res.body.key as string, ...extra };
  }
  const sendPortal = (client: DonorClient, body: unknown, key = randomUUID()) => client.write(`${P}/submissions`, body, { "Idempotency-Key": key });
  const find = async (staff: Client, ref: string) => ((await staff.get(`${S}?limit=100`)).body as Paginated<DonationSubmission>).data.find((x) => x.payment.transactionRef === ref);

  it("waits for the staff member who added the donor, then appears in the donor's donations", async () => {
    const { donor, client } = await portalDonor(pm);
    expect((await client.get(`${P}/donation-form`)).body.paymentMethods.length).toBeGreaterThan(0);
    const body = await portalForm(client);
    const key = randomUUID();
    const before = await counts();
    expect((await sendPortal(client, body, key)).status).toBe(201);
    expect((await sendPortal(client, body, key)).status).toBe(200);
    expect(await counts()).toEqual(before);
    expect((await client.get(`${P}/submissions`)).body.data).toMatchObject([{ status: "pending", amount: "900.00", referenceNo: body.payment.transactionRef }]);
    expect((await client.get(`${P}/donations`)).body.data).toEqual([]);

    const sub = await find(pm, body.payment.transactionRef);
    expect(sub).toMatchObject({ channel: "portal", representative: "Test project_manager", donor: { fullName: null, phone: null }, matches: [{ donorId: donor.id, by: "account" }] });
    expect(await find(otherPm, body.payment.transactionRef)).toBeUndefined();
    const accepted = (await finance.post(`${S}/${sub?.id}/accept`)).body as DonationSubmission;
    expect(accepted.recorded?.donorId).toBe(donor.id);
    expect((await pm.get(`/v1/donations/${accepted.recorded?.donationId}`)).body).toMatchObject({ amount: "900.00", status: "paid", proofCount: 1, recordedBy: "Test project_manager" });
    expect((await client.get(`${P}/donations`)).body.data).toMatchObject([{ id: accepted.recorded?.donationId }]);
    expect((await client.get(`${P}/submissions`)).body.data).toEqual([]);
  });

  it("a rejected one shows as rejected, without the staff note", async () => {
    const { client } = await portalDonor(pm);
    const body = await portalForm(client);
    await sendPortal(client, body);
    await pm.post(`${S}/${(await find(pm, body.payment.transactionRef))?.id}/reject`, { note: "Private staff note" });
    const res = await client.get(`${P}/submissions`);
    expect(res.body.data).toMatchObject([{ status: "rejected" }]);
    expect(JSON.stringify(res.body)).not.toContain("Private staff note");
  });

  it("with nobody responsible, goes to roles that see all records, and belongs to whoever accepts it", async () => {
    const { client: leaver, user } = await clientFor("project_manager");
    const { client } = await portalDonor(leaver);
    await asOperator((db) => db.query("UPDATE app.users SET is_active = false WHERE id = $1", [user.id]));
    const body = await portalForm(client);
    expect((await sendPortal(client, body)).status).toBe(201);
    expect(await find(pm, body.payment.transactionRef)).toBeUndefined();
    const sub = await find(finance, body.payment.transactionRef);
    expect(sub?.representative).toBeNull();
    expect((await pm.post(`${S}/${sub?.id}/accept`)).status).toBe(404);
    const accepted = (await finance.post(`${S}/${sub?.id}/accept`)).body as DonationSubmission;
    expect(accepted.representative).toBe("Test finance");
    expect((await finance.get(`/v1/donations/${accepted.recorded?.donationId}`)).body.recordedBy).toBe("Test finance");
  });

  it("follows the same rules: reference number, own upload, CSRF, and a donor session", async () => {
    const { client } = await portalDonor(pm);
    const { client: other } = await portalDonor(pm);
    const body = await portalForm(client);
    expect((await sendPortal(client, body)).status).toBe(201);
    const again = await sendPortal(other, await portalForm(other, { payment: body.payment }));
    expect([again.status, slug(again)]).toEqual([409, "reference-already-used"]);
    const viaLink = await send(await form({ amount: "900", payment: body.payment }));
    expect([viaLink.status, slug(viaLink)]).toEqual([409, "reference-already-used"]);
    const stolen = await sendPortal(other, await portalForm(other, { proofKey: (await portalForm(client)).proofKey }));
    expect(stolen.status).toBe(422);
    expect((await sendPortal(other, await portalForm(other, { payment: { ...body.payment, transactionRef: undefined } }))).status).toBe(422);
    expect((await client.post(`${P}/submissions`, body, { "Idempotency-Key": randomUUID() })).status).toBe(403);
    for (const c of [anyone(), pm]) expect((await c.get(`${P}/submissions`)).status).toBe(401);
    expect((await other.get(`${P}/submissions`)).body.data).toEqual([]);
  });
});

describe("rejected submissions are deleted after 90 days", () => {
  it("with their proof, and leave no personal details behind; nothing else can be deleted", async () => {
    const [old, recent, waiting] = [await submission({ donor: { fullName: "Forgotten Person" } }), await submission(), await submission()];
    for (const x of [old, recent]) expect((await pm.post(`${S}/${x.id}/reject`)).status).toBe(200);
    const age = (id: string, days: number) => asOperator((db) => db.query("UPDATE app.donation_submissions SET decided_at = now() - make_interval(days => $2) WHERE id = $1", [id, days]));
    await age(old.id, 91);
    await age(recent.id, 89);
    const keyOf = async (id: string) => (await query<{ proof_key: string }>("SELECT proof_key FROM donation_submissions WHERE id = $1", [id]))[0]?.proof_key as string;
    const [oldKey, recentKey] = [await keyOf(old.id), await keyOf(recent.id)];
    for (const id of [recent.id, waiting.id]) await expect(query("DELETE FROM donation_submissions WHERE id = $1", [id])).rejects.toThrow(/90 days/);

    // While the file store refuses, the row stays for the next run.
    setStorage({ ...storage, remove: async () => Promise.reject(new Error("store is down")) });
    expect(await purgeRejectedSubmissions()).toEqual({ deleted: 0, failed: 1 });
    setStorage(storage);
    expect(await purgeRejectedSubmissions()).toEqual({ deleted: 1, failed: 0 });
    expect([objects.has(oldKey), objects.has(recentKey)]).toEqual([false, true]);
    expect((await pm.get(`${S}/${old.id}`)).status).toBe(404);
    for (const x of [recent, waiting]) expect((await pm.get(`${S}/${x.id}`)).status).toBe(200);
    const log = await query("SELECT old_data::text, new_data::text FROM audit_log WHERE record_id = $1", [old.id]);
    expect(log.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(log)).not.toContain("Forgotten");
  });
});

describe("virus scan of PDFs", () => {
  const published = () => [...objects.keys()].filter((k) => k.startsWith("proofs/")).length;
  const staffUpload = async (): Promise<string> => {
    const { key } = (await pm.post("/v1/donation-proof-uploads", { mimeType: "application/pdf", bytes: PDF.length })).body as ImagePresigned;
    await storage.put(key, PDF, "application/pdf");
    return key;
  };
  const newDonation = async (proofKey: string) => {
    const donor = (await pm.post("/v1/donors", { fullName: "Scan Donor", phone: uniquePhone() })).body as Donor;
    return pm.post("/v1/donations", { donorId: donor.id, donationDate: "2026-12-20", amount: "10", proofKey }, { "Idempotency-Key": randomUUID() });
  };
  afterEach(() => setScanner(undefined));

  it.each([
    ["Win.Test.EICAR_HDB-1", "did not pass the virus check"],
    ["Heuristics.Encrypted.PDF", "This PDF is protected"],
    ["Heuristics.Limits.Exceeded.MaxFiles", "too complex"],
  ])("refuses %s and deletes the upload; nothing is recorded", async (signature, message) => {
    setScanner(async () => ({ clean: false, signature }));
    const before = [published(), await counts()];
    const key = await upload();
    const res = await send(await form({ proofKey: key }));
    expect(res.status).toBe(422);
    expect(problem(res).errors?.[0]).toMatchObject({ path: "proofKey", message: expect.stringContaining(message) as string });
    // What the scanner calls it is for the log, not for whoever sent it.
    expect(JSON.stringify(res.body)).not.toContain(signature);
    expect(objects.has(key)).toBe(false);
    expect([published(), await counts()]).toEqual(before);
  });

  it("also covers what staff upload", async () => {
    setScanner(async () => ({ clean: false, signature: "Win.Test.EICAR_HDB-1" }));
    expect((await newDonation(await staffUpload())).status).toBe(422);
    setScanner(undefined);
    const donation = (await newDonation(await staffUpload())).body as Donation;
    setScanner(async () => ({ clean: false, signature: "Win.Test.EICAR_HDB-1" }));
    const res = await pm.post(`/v1/donations/${donation.id}/proofs`, { key: await staffUpload() });
    expect([res.status, problem(res).errors?.[0]?.path]).toEqual([422, "key"]);
  });

  it("without the scanner no PDF is accepted, but pictures are; the same form works once it is back", async () => {
    setScanner(async () => Promise.reject(new Error("connect ECONNREFUSED")));
    const body = await form();
    const key = randomUUID();
    const res = await send(body, key);
    expect([res.status, slug(res), problem(res).errors?.[0]?.path]).toEqual([503, "virus-scan-unavailable", "proofKey"]);
    expect(JSON.stringify(res.body)).not.toContain("ECONNREFUSED");
    const picture = await sharp({ create: { width: 30, height: 30, channels: 3, background: "red" } }).png().toBuffer();
    expect((await send(await form({ proofKey: await upload(picture, "image/png") }))).status).toBe(201);
    setScanner(undefined);
    expect((await send(body, key)).status).toBe(201);
  });
});
