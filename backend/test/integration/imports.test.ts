/** Build plan M7.1 — spreadsheet import: staging → dry-run report → single-transaction commit. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { COOKIE_CSRF, CSRF_HEADER, type Donor, type ImportBatch, type ImportQueued } from "@hope/shared";
import { drainJobs } from "../../src/jobs/queue";
import { seeAllRecordsInThisFile, app, Client, clientFor, ORIGIN, problem, query, type TestUser, uniquePhone } from "../helpers";
import { emailLookup } from "../../src/modules/donors/contacts";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let admin: Client;
let adminUser: TestUser;
let finance: Client;
const tag = randomUUID().slice(0, 8);

beforeAll(async () => {
  ({ client: admin, user: adminUser } = await clientFor("admin"));
  ({ client: finance } = await clientFor("finance"));
});

/** Sends the CSV as the request body, the way the portal does. */
function uploadCsv(client: Client, csv: string, filename = "tracking.csv", contentType = "text/csv") {
  return request(app)
    .post(`/v1/imports/spreadsheet?filename=${encodeURIComponent(filename)}`)
    .set("Origin", ORIGIN)
    .set("X-Forwarded-For", client.ip)
    .set("Cookie", [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; "))
    .set(CSRF_HEADER, client.cookies.get(COOKIE_CSRF) ?? "")
    .set("Content-Type", contentType)
    .send(csv);
}

async function analyse(csv: string): Promise<ImportBatch> {
  const res = await uploadCsv(admin, csv);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await drainJobs();
  const batch = await admin.get(`/v1/imports/${(res.body as ImportQueued).importId}`);
  expect(batch.status).toBe(200);
  return batch.body as ImportBatch;
}

async function commit(batch: ImportBatch, resolutions: { key: string; donorId: string | null }[] = []): Promise<ImportBatch> {
  const res = await admin.post(`/v1/imports/${batch.id}/commit`, { resolutions });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await drainJobs();
  return (await admin.get(`/v1/imports/${batch.id}`)).body as ImportBatch;
}

const HEADER = "Donor Name,Email,Phone,City,Country,Date,Amount,Currency,Purpose,Method,Paid,Payment date,Reference";
const email = (name: string) => `${name}.${tag}@example.org`;

describe("upload and dry-run", () => {
  it("stages the rows, then reports what a commit would do — without writing anything real", async () => {
    const existing = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: `Existing ${tag}`, email: email("existing") })).body as Donor;
    const similar = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: `Muhammad Rashid Qureshi ${tag}` })).body as Donor;
    const donorsBefore = await query<{ n: number }>("SELECT count(*)::int n FROM donors");

    const csv = [
      HEADER,
      `New Person ${tag},${email("new")},0300 1234567,Lahore,Pakistan,03/08/2026,"100,000",,Winter relief,Bank,"40,000",,FT-${tag}-1`,
      `New Person ${tag},${email("new").toUpperCase()},,,,05/08/2026,5000,,,,,,`,
      `Someone Else,${email("existing")},,,,2026-08-04,2500,USD,,cash,2500,04/08/2026,`,
      `Muhammad Rashid Qureshi ${tag}.,,,,,3 Aug 2026,750,,,,,,`,
      `No Email ${tag},,,,,01/08/2026,300,,,,,,`,
      `,,,,,01/08/2026,300,,,,,,`,
      `Bad Date ${tag},,,,,sometime,300,,,,,,`,
      `Over Paid ${tag},,,,,01/08/2026,300,,,cash,301,,`,
      `Dup Ref ${tag},,,,,01/08/2026,300,,,bank,300,,FT-${tag}-1`,
    ].join("\r\n");

    const batch = await analyse(csv);
    expect(batch).toMatchObject({ filename: "tracking.csv", status: "ready", rowCount: 9, result: null, error: null });
    const report = batch.report!;
    expect(report).toMatchObject({
      rows: 9,
      valid: 5,
      rejected: 4,
      donorsToCreate: 2, // "New Person" (two rows, one donor) and "No Email"
      donorsToMerge: 1, // matched on exact email, whatever the name in the file
      donorsToReview: 1, // nearly the same name as an existing donor
      donations: 5,
      payments: 2,
      warnings: 0,
    });
    expect(report.totals.sort((a, b) => a.currency.localeCompare(b.currency))).toEqual([
      { currency: "PKR", pledged: "106050.00", paid: "40000.00" },
      { currency: "USD", pledged: "2500.00", paid: "2500.00" },
    ]);
    expect(report.rejectedRows).toEqual([
      { rowNo: 7, donorName: null, reason: "Donor name is missing" },
      { rowNo: 8, donorName: `Bad Date ${tag}`, reason: 'Donation date "sometime" is not a date (use DD/MM/YYYY)' },
      { rowNo: 9, donorName: `Over Paid ${tag}`, reason: "Payment amount is more than the donation amount" },
      { rowNo: 10, donorName: `Dup Ref ${tag}`, reason: "The same transaction reference appears earlier in this file" },
    ]);
    expect(report.reviews).toHaveLength(1);
    expect(report.reviews[0]).toMatchObject({ name: `Muhammad Rashid Qureshi ${tag}.`, rows: 1 });
    expect(report.reviews[0]!.candidates[0]).toMatchObject({ id: similar.id, fullName: similar.fullName });
    expect(report.reviews[0]!.candidates[0]!.similarity).toBeGreaterThan(0.8);

    // Dry run: the real tables are untouched.
    expect(await query<{ n: number }>("SELECT count(*)::int n FROM donors")).toEqual(donorsBefore);
    expect((await finance.get(`/v1/donations?donorId=${existing.id}`)).body.data).toEqual([]);

    // ---- commit needs a decision for the possible duplicate ----
    const undecided = await admin.post(`/v1/imports/${batch.id}/commit`, {});
    expect(undecided.status).toBe(422);
    expect(problem(undecided).errors?.[0]?.message).toContain("Decide what to do");
    const stranger = await admin.post(`/v1/imports/${batch.id}/commit`, {
      resolutions: [{ key: report.reviews[0]!.key, donorId: existing.id }],
    });
    expect(stranger.status).toBe(422);
    expect(problem(stranger).errors?.[0]?.message).toContain("not one of the suggested matches");

    const done = await commit(batch, [{ key: report.reviews[0]!.key, donorId: similar.id }]);
    expect(done.status).toBe("committed");
    expect(done.committedAt).not.toBeNull();
    expect(done.result).toEqual({ donorsCreated: 2, donorsMerged: 2, donations: 5, payments: 2, rowsSkipped: 4 });
    // One notification for the whole file (not one per row), in the same transaction.
    expect(await query("SELECT kind, actor_id, summary->'counts' AS counts FROM notifications WHERE entity_id = $1", [batch.id])).toEqual([
      { kind: "import_committed", actor_id: adminUser.id, counts: { donors: 2, donations: 5, payments: 2 } },
    ]);

    // ---- what was written ----
    // Donor emails are stored encrypted; exact matches go through the blind index.
    const createdIds = await query<{ id: string }>("SELECT id FROM donors WHERE email_hash = $1", [emailLookup(email("new"))]);
    expect(createdIds).toHaveLength(1);
    const created = [(await finance.get(`/v1/donors/${createdIds[0]!.id}`)).body as Donor];
    expect(created[0]).toMatchObject({ fullName: `New Person ${tag}`, phone: "+92 300 1234567", city: "Lahore", country: "PK" });
    expect(created[0]!.donorCode).toMatch(/^DN-\d{6}$/);
    const theirs = (await finance.get(`/v1/donations?donorId=${created[0]!.id}`)).body.data as { amount: string; status: string; amountPaid: string }[];
    expect(theirs.map((d) => [d.amount, d.amountPaid, d.status]).sort()).toEqual([
      ["100000.00", "40000.00", "partially_paid"],
      ["5000.00", "0.00", "pending"],
    ]);
    // Merged donors keep their own name; the donation is attached to them.
    const merged = (await finance.get(`/v1/donations?donorId=${existing.id}`)).body.data as { amount: string; currency: string; status: string }[];
    expect(merged).toMatchObject([{ amount: "2500.00", currency: "USD", status: "paid" }]);
    expect((await finance.get(`/v1/donors/${existing.id}`)).body.fullName).toBe(`Existing ${tag}`);
    expect((await finance.get(`/v1/donations?donorId=${similar.id}`)).body.data).toHaveLength(1);

    // Every row the trigger wrote is tagged IMPORT, with the administrator as the actor.
    // (Opening the donor above was recorded too, as a VIEW: only writes are checked here.)
    const audit = await query<{ action: string; actor_id: string; table_name: string }>(
      "SELECT DISTINCT action, actor_id, table_name FROM audit_log WHERE record_id = $1 AND action <> 'VIEW'",
      [created[0]!.id],
    );
    expect(audit).toEqual([{ action: "IMPORT", actor_id: adminUser.id, table_name: "donors" }]);
    const payments = await query<{ action: string }>(
      "SELECT a.action FROM audit_log a JOIN payments p ON p.id = a.record_id WHERE p.transaction_ref = $1",
      [`FT-${tag}-1`],
    );
    expect(payments).toEqual([{ action: "IMPORT" }]);
    // The tag is transaction-local: ordinary writes afterwards are INSERTs again.
    const after = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "After Import" })).body as Donor;
    expect(await query("SELECT action FROM audit_log WHERE record_id = $1", [after.id])).toEqual([{ action: "INSERT" }]);

    // The uploaded cells are not kept, and the batch cannot be committed twice.
    expect(await query("SELECT 1 FROM staging.import_rows WHERE batch_id = $1", [batch.id])).toEqual([]);
    expect((await admin.post(`/v1/imports/${batch.id}/commit`, {})).status).toBe(409);
    expect((await admin.get("/v1/imports")).body.data.map((b: ImportBatch) => b.id)).toContain(batch.id);
  });

  it("rejects a reference that is already recorded, and creating a new donor is a valid review decision", async () => {
    const donor = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: `Fatima Zahra Siddiqui ${tag}` })).body as Donor;
    await finance.post(
      "/v1/donations",
      { donorId: donor.id, donationDate: "2026-07-01", amount: "10", payment: { method: "cash", amount: "10", paymentDate: "2026-07-01", transactionRef: `OLD-${tag}` } },
      { "Idempotency-Key": randomUUID() },
    );
    const batch = await analyse(
      [
        "name,date,amount,method,paid,ref",
        `Somebody ${tag},01/07/2026,10,cash,10,OLD-${tag}`,
        `Fatima Zahra Siddiqui ${tag},02/07/2026,20,,,`,
      ].join("\n"),
    );
    expect(batch.report).toMatchObject({ valid: 1, rejected: 1, donorsToReview: 1 });
    expect(batch.report!.rejectedRows[0]!.reason).toBe("A payment with this method and transaction reference is already recorded");

    const done = await commit(batch, [{ key: batch.report!.reviews[0]!.key, donorId: null }]);
    expect(done.result).toMatchObject({ donorsCreated: 1, donorsMerged: 0, donations: 1 });
    const namesakes = await query("SELECT 1 FROM donors WHERE full_name = $1", [`Fatima Zahra Siddiqui ${tag}`]);
    expect(namesakes).toHaveLength(2);
  });

  it("is all-or-nothing: if one row cannot be written, no row is", async () => {
    const batch = await analyse(["name,email,date,amount", `Atomic A ${tag},${email("atomic-a")},01/07/2026,10`, `Atomic B ${tag},${email("atomic-b")},01/07/2026,20`].join("\n"));
    expect(batch.report).toMatchObject({ valid: 2, donorsToCreate: 2 });
    // Someone registers the second donor's email between the report and the commit.
    await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Got there first", email: email("atomic-b") });

    const failed = await commit(batch);
    expect(await query("SELECT 1 FROM notifications WHERE entity_id = $1", [batch.id])).toEqual([]);
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("The import could not be committed. Nothing was imported.");
    expect(failed.result).toBeNull();
    expect(await query("SELECT 1 FROM donors WHERE email_hash = $1", [emailLookup(email("atomic-a"))])).toEqual([]);
    expect(await query("SELECT 1 FROM donations d JOIN donors o ON o.id = d.donor_id WHERE o.email_hash = $1", [emailLookup(email("atomic-b"))])).toEqual([]);
  });
});

describe("validation and access", () => {
  it("422 with a clear reason for files that cannot be imported", async () => {
    const reason = async (csv: string, contentType = "text/csv") => {
      const res = await uploadCsv(admin, csv, "x.csv", contentType);
      expect(res.status, csv.slice(0, 40)).toBe(422);
      return (res.body as { errors?: { message: string }[] }).errors?.[0]?.message;
    };
    expect(await reason("name,date,amount\n")).toBe("The file has no data rows");
    expect(await reason("email,city\na@b.co,Lahore")).toBe("Missing columns: Donor name, Donation date, Amount");
    expect(await reason('name,date,amount\n"broken,01/01/2026,5')).toBe("The file ends inside a quoted cell");
    // JSON is not a spreadsheet.
    expect(await reason(JSON.stringify({ rows: [] }), "application/json")).toContain("Send the CSV file");
  });

  it("413 for a file over 5 MB", async () => {
    const res = await uploadCsv(admin, `name,date,amount\n${"x".repeat(5 * 1024 * 1024 + 10)}`);
    expect(res.status).toBe(413);
  });

  it("administrators only; 404 and 409 for unknown or unready batches", async () => {
    expect((await uploadCsv(finance, "name,date,amount\nA B,01/01/2026,5")).status).toBe(403);
    expect((await finance.get("/v1/imports")).status).toBe(403);
    expect((await new Client().get("/v1/imports")).status).toBe(401);
    expect((await admin.get(`/v1/imports/${randomUUID()}`)).status).toBe(404);
    expect((await admin.post(`/v1/imports/${randomUUID()}/commit`, {})).status).toBe(404);

    const empty = await analyse("name,date,amount\n,01/01/2026,5");
    expect(empty.report).toMatchObject({ valid: 0, rejected: 1 });
    const res = await admin.post(`/v1/imports/${empty.id}/commit`, {});
    expect(res.status).toBe(409);
    expect(problem(res).detail).toBe("There are no valid rows to import");
  });
});
