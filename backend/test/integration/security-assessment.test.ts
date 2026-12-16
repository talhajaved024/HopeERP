/**
 * Regression tests for the security assessment of 1 December 2026 (Cybersecurity_Assessment_Report.pdf).
 * One block per finding, named by its id. SEC-003 (payment retries) is in donations-payments.test.ts,
 * the donor half of SEC-002 in donor-portal.test.ts, SEC-007 in the portal's BFF route test.
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Donation, Donor, IpBlock } from "@hope/shared";
import { db } from "../../src/db/client";
import { setMailer, type Mail } from "../../src/lib/mailer";
import { describeDatabaseError, serializeError, withoutBoundValues } from "../../src/lib/safe-error";
import { setStorage, SourceChangedError, type ObjectStorage } from "../../src/lib/storage";
import { flushBackground } from "../../src/modules/auth/service";
import { processDonationMedia, type DonationMediaJob } from "../../src/modules/donation-media/service";
import { invalidateCatalog } from "../../src/modules/lookups/catalog";
import { flushSecurityEvents, refreshBlocks } from "../../src/modules/security/monitor";
import { describeProbe, probeInBody } from "../../src/modules/security/probe";
import { asOperator, Client, makeUser, PASSWORD, problem, query, signIn, slug, type TestUser, uniquePhone } from "../helpers";

const outbox: Mail[] = [];
let finance: Client;
let financeUser: TestUser;
let superAdmin: Client;
let donor: Donor;

const key = () => ({ "Idempotency-Key": randomUUID() });

/**
 * Client addresses of this file come from a range of their own. The other test files number
 * theirs from 10.0.0.1, and the database (with the addresses they got blocked) is shared: this
 * file reloads the block list, and must not find its own clients on it.
 */
let lastAddress = 0;
function fresh(): Client {
  lastAddress += 1;
  return Object.assign(new Client(), { ip: `172.20.${(lastAddress >> 8) & 255}.${lastAddress & 255}` });
}

beforeAll(async () => {
  setMailer({ send: async (mail) => void outbox.push(mail) });
  financeUser = await makeUser("finance");
  finance = await signIn(financeUser, fresh());
  superAdmin = await signIn(await makeUser("super_admin"), fresh());
  donor = (await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Assessment Donor" })).body as Donor;
});

describe("SEC-001: a first payment needs the payment permission", () => {
  // A role that may record donations but not payments. Removed again afterwards: other test files
  // list the roles.
  const role = `entry_${randomUUID().slice(0, 8)}`;
  let clerk: Client;
  let clerkUser: TestUser;

  beforeAll(async () => {
    await asOperator(async (op) => {
      await op.query("INSERT INTO app.roles (code, label) VALUES ($1, 'Donation entry')", [role]);
      await op.query("INSERT INTO app.role_permissions (role_code, permission) VALUES ($1, 'donors:read'), ($1, 'donations:write')", [role]);
    });
    invalidateCatalog();
    clerkUser = await makeUser(role, { enrolled: true });
    clerk = await signIn(clerkUser, fresh());
  });

  afterAll(async () => {
    await asOperator(async (op) => {
      await op.query("UPDATE app.users SET role = 'viewer', is_active = false WHERE id = $1", [clerkUser.id]);
      await op.query("DELETE FROM app.role_permissions WHERE role_code = $1", [role]);
      await op.query("DELETE FROM app.roles WHERE code = $1", [role]);
    });
    invalidateCatalog();
  });

  const body = (extra: Record<string, unknown> = {}) => ({ donorId: donor.id, donationDate: "2026-08-03", amount: "5000", ...extra });
  const payment = { method: "cash", amount: "5000", paymentDate: "2026-08-03" };

  it("lets the role record a donation on its own", async () => {
    const res = await clerk.post("/v1/donations", body(), key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ amountPaid: "0.00", status: "pending" });
  });

  it("refuses a donation that carries a payment, and writes neither", async () => {
    const headers = key();
    const res = await clerk.post("/v1/donations", body({ payment }), headers);
    expect(res.status).toBe(403);
    expect(problem(res).detail).toBe("You may record donations but not payments");
    expect(await query("SELECT 1 FROM donations WHERE idempotency_key = $1", [headers["Idempotency-Key"]])).toEqual([]);
    expect(await query("SELECT 1 FROM payments WHERE recorded_by = $1", [clerkUser.id])).toEqual([]);
    // Nor through the payment endpoint itself.
    const pledge = (await clerk.post("/v1/donations", body(), key())).body as Donation;
    expect((await clerk.post(`/v1/donations/${pledge.id}/payments`, payment, key())).status).toBe(403);
  });

  it("still records donation and payment together for finance", async () => {
    const res = await finance.post("/v1/donations", body({ payment }), key());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ amountPaid: "5000.00", status: "paid" });
  });
});

describe("SEC-002: a locked account is recovered through the emailed reset link", () => {
  it("unlocks staff at once with a new password, while guesses stay refused with one answer", async () => {
    const user = await makeUser("viewer");
    for (let i = 0; i < 5; i++) await fresh().post("/v1/auth/login", { email: user.email, password: "a wrong guess 123" });
    const locked = await fresh().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    expect(locked.status).toBe(401);
    const [before] = await query<{ locked: boolean }>("SELECT locked_until > now() AS locked FROM users WHERE id = $1", [user.id]);
    expect(before?.locked).toBe(true);

    // The owner of the mailbox does not have to wait for the lock, or for the attacker to stop.
    outbox.length = 0;
    const asked = await fresh().post("/v1/auth/forgot-password", { email: user.email });
    const unknown = await fresh().post("/v1/auth/forgot-password", { email: `nobody-${randomUUID()}@example.org` });
    expect([asked.status, asked.body]).toEqual([unknown.status, unknown.body]);
    await flushBackground();
    const token = decodeURIComponent(/token=([^\s&]+)/.exec(outbox.find((m) => m.to === user.email)?.text ?? "")?.[1] ?? "");
    const next = "a recovered passphrase 2026";
    expect((await fresh().post("/v1/auth/reset-password", { token, password: next })).status).toBe(204);

    const [after] = await query<{ failed_logins: number; locked_until: Date | null }>("SELECT failed_logins, locked_until FROM users WHERE id = $1", [user.id]);
    expect(after).toEqual({ failed_logins: 0, locked_until: null });
    await signIn({ ...user, password: next }, fresh());

    // The old password and a wrong one get the same answer as before.
    const old = await fresh().post("/v1/auth/login", { email: user.email, password: PASSWORD });
    const wrong = await fresh().post("/v1/auth/login", { email: `nobody-${randomUUID()}@example.org`, password: PASSWORD });
    expect([old.status, problem(old).detail]).toEqual([wrong.status, problem(wrong).detail]);
  });
});

describe("SEC-004: database errors are logged without the values they failed on", () => {
  const MARKER = `marker-${randomUUID()}`;
  const lines: string[] = [];
  const sink = { write: (line: string) => void lines.push(line) };
  // The two ways an error reaches the log: the application logger, and pino-http's request logger
  // (which serialises the error first and hands over the result).
  const appLog = pino({ serializers: { err: serializeError } }, sink);
  const httpLog = pino({ serializers: { err: (err: Error) => serializeError(pino.stdSerializers.err(err)) } }, sink);

  async function failing(run: () => Promise<unknown>): Promise<unknown> {
    try {
      await run();
    } catch (err) {
      return err;
    }
    throw new Error("the query was expected to fail");
  }

  it("keeps the SQLSTATE and where it happened, and drops message, parameters and detail", async () => {
    const badInput = await failing(() => db.execute(sql`SELECT ${MARKER}::uuid`));
    // A unique violation: PostgreSQL's detail quotes the duplicate value.
    const duplicate = await failing(() =>
      db.execute(sql`INSERT INTO app.security_anomalies (kind, severity, subject_type, subject, status)
                     VALUES ('brute_force', 'low', 'account', ${MARKER}, 'open'), ('brute_force', 'low', 'account', ${MARKER}, 'open')`),
    );
    // What is being guarded against is real: the raw errors do carry the value.
    expect(String((badInput as Error).message)).toContain(MARKER);
    expect(JSON.stringify(pino.stdSerializers.err(duplicate as Error))).toContain(MARKER);

    for (const err of [badInput, duplicate]) {
      appLog.error({ err, requestId: "req-1" }, "unhandled error");
      httpLog.error({ err }, "request errored");
      appLog.warn({ err: new Error("wrapped", { cause: err }) }, "wrapped");
    }
    expect(lines).toHaveLength(6);
    expect(lines.join("\n")).not.toContain(MARKER);
    expect(lines.join("\n")).not.toContain("Failed query");

    const first = JSON.parse(lines[0] ?? "{}") as { requestId: string; err: Record<string, string> };
    expect(first.requestId).toBe("req-1");
    expect(first.err).toMatchObject({ type: "DatabaseError", code: "22P02", message: "database error 22P02" });
    expect(first.err.queryFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(first.err.stack).toMatch(/^\s+at /);
    expect(describeDatabaseError(duplicate)).toMatchObject({ code: "23505", constraint: "security_anomalies_open_uq", table: "security_anomalies" });
  });

  it("gives a failed job an error without the values (what the queue stores)", async () => {
    const err = await failing(() => db.execute(sql`SELECT ${MARKER}::uuid`));
    const clean = withoutBoundValues(err);
    expect(clean.message).toBe("database error 22P02");
    expect(`${clean.message} ${clean.stack}`).not.toContain(MARKER);
    // Anything that is not a database error is passed on as it is.
    const other = new Error("The mail server refused the message");
    expect(withoutBoundValues(other)).toBe(other);
  });

  it("logs every other error as before", () => {
    lines.length = 0;
    appLog.error({ err: new TypeError("Cannot read properties of undefined") }, "unhandled error");
    appLog.warn({ err: "Valkey unavailable" }, "a plain message");
    expect(JSON.parse(lines[0] ?? "{}").err).toMatchObject({ type: "TypeError", message: "Cannot read properties of undefined" });
    expect(JSON.parse(lines[1] ?? "{}").err).toBe("Valkey unavailable");
  });
});

describe("SEC-005: a block made by hand applies on the allowlisted network too", () => {
  // The test server's allowlist is 192.0.2.0/24 (test/global-setup.ts).
  const at = (ip: string) => Object.assign(new Client(), { ip });
  const reaches = async (client: Client) => (await client.get("/v1/auth/me")).status;
  const blocks = async () => (await superAdmin.get("/v1/security/blocks")).body.data as IpBlock[];
  const block = async (network: string) => {
    const res = await superAdmin.post("/v1/security/blocks", { network, reason: "Compromised machine" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  };
  const lift = (id: string) => superAdmin.post(`/v1/security/blocks/${id}/lift`);

  it("refuses a manually blocked office address, and only that one, until the block is lifted", async () => {
    const machine = at("192.0.2.77");
    const colleague = at("192.0.2.78");
    expect(await reaches(machine)).toBe(401);

    const id = await block(machine.ip);
    expect(await reaches(machine)).toBe(403);
    expect(slug(await machine.get("/v1/auth/me"))).toBe("blocked");
    expect(await reaches(colleague)).toBe(401);
    // The operator sees that this block overrides the allowlist.
    expect((await blocks()).find((b) => b.id === id)).toMatchObject({ automatic: false, onAllowlist: true });

    expect((await lift(id)).status).toBe(204);
    expect(await reaches(machine)).toBe(401);
  });

  it("applies a manually blocked network that overlaps the allowlist, and IPv6", async () => {
    const inside = at("192.0.2.70");
    const outside = at("192.0.2.200");
    const net = await block("192.0.2.64/28");
    expect([await reaches(inside), await reaches(outside)]).toEqual([403, 401]);
    await lift(net);
    expect(await reaches(inside)).toBe(401);

    const v6 = at("2001:db8::5");
    const v6Block = await block("2001:db8::/64");
    expect(await reaches(v6)).toBe(403);
    expect((await blocks()).find((b) => b.id === v6Block)).toMatchObject({ automatic: false, onAllowlist: false });
    await lift(v6Block);
    expect(await reaches(v6)).toBe(401);
  });

  it("keeps the allowlist exempt from automatic blocks, and says so in the list", async () => {
    const office = at("192.0.2.90");
    // An attack payload from the office: that request is refused, the address is not blocked.
    expect((await office.post("/v1/auth/login", { email: "' OR 1=1 --", password: "x".repeat(12) })).status).toBe(403);
    await flushSecurityEvents();
    expect(await reaches(office)).toBe(401);

    // Even an automatic block that exists for the address (made by another API instance, or
    // before the address was allowlisted) does not apply to it.
    const inserted = await asOperator((op) =>
      op.query<{ id: string }>("INSERT INTO app.ip_blocks (network, reason) VALUES ($1::cidr, 'Automatic: brute_force') RETURNING id", [office.ip]),
    );
    const id = inserted.rows[0]?.id ?? "";
    await refreshBlocks();
    expect(await reaches(office)).toBe(401);
    expect((await blocks()).find((b) => b.id === id)).toMatchObject({ automatic: true, onAllowlist: true });
    await lift(id);

    // Outside the allowlist an automatic block does apply.
    const stranger = fresh();
    const other = await asOperator((op) =>
      op.query<{ id: string }>("INSERT INTO app.ip_blocks (network, reason) VALUES ($1::cidr, 'Automatic: brute_force') RETURNING id", [stranger.ip]),
    );
    await refreshBlocks();
    expect(await reaches(stranger)).toBe(403);
    expect((await blocks()).find((b) => b.id === other.rows[0]?.id)).toMatchObject({ automatic: true, onAllowlist: false });
    await lift(other.rows[0]?.id ?? "");
  });

  it("refuses a block that would lock out the person making it", async () => {
    for (const network of [superAdmin.ip, "172.16.0.0/12"]) {
      const res = await superAdmin.post("/v1/security/blocks", { network, reason: "Too wide" });
      expect(res.status).toBe(422);
      expect(problem(res).errors?.[0]).toMatchObject({ path: "network" });
    }
    expect(await reaches(superAdmin)).toBe(200);
  });
});

describe("SEC-006: probe events never keep what was typed", () => {
  const SECRET = `tkt${randomUUID().replace(/-/g, "")}`;

  it("describes a probe by rule, field and length only", () => {
    const probe = probeInBody({ email: "someone@example.org", ticket: `${SECRET}' OR '1'='1` });
    expect(probe).toEqual({ field: "ticket", rule: "sql_tautology", length: "17-64" });
    expect(describeProbe(probe!)).toBe("sql_tautology in ticket (17-64 characters)");
    expect(JSON.stringify(probeInBody({ token: { $ne: SECRET } }))).not.toContain(SECRET);
  });

  it("stores no part of a code, ticket, token or attacking email in events or anomalies", async () => {
    const attempts: [string, Record<string, unknown>][] = [
      ["/v1/auth/mfa", { ticket: `${SECRET}' OR '1'='1`, code: "123456" }],
      ["/v1/auth/mfa", { ticket: "x".repeat(30), code: `${SECRET};select 1` }],
      ["/v1/auth/reset-password", { token: `${SECRET}{{7*7}}`, password: "a long enough password 1" }],
      ["/v1/auth/login", { email: `${SECRET}' OR 1=1 --`, password: "a long enough password 1" }],
    ];
    const attackers: string[] = [];
    for (const [path, body] of attempts) {
      const attacker = fresh();
      attackers.push(attacker.ip);
      const res = await attacker.post(path, body);
      expect(res.status, path).toBe(403);
      expect(slug(res)).toBe("blocked");
    }
    await flushSecurityEvents();

    const events = await asOperator((op) =>
      op.query<{ detail: string }>("SELECT detail FROM app.security_events WHERE kind = 'probe' AND host(ip) = ANY($1) ORDER BY id", [attackers]),
    );
    // What the operator needs is still there…
    expect(events.rows.map((r) => r.detail)).toEqual([
      "sql_tautology in ticket (17-64 characters)",
      "sql_statement in code (17-64 characters)",
      "template_injection in token (17-64 characters)",
      "sql_tautology in email (17-64 characters)",
    ]);
    // …and the value is nowhere: not in an event, not in the anomaly raised from it.
    const leaked = await asOperator((op) =>
      op.query<{ n: number }>(
        `SELECT (SELECT count(*) FROM app.security_events WHERE concat_ws(' ', target, detail, path, user_agent) LIKE $1)::int
              + (SELECT count(*) FROM app.security_anomalies WHERE details::text LIKE $1 OR subject LIKE $1)::int AS n`,
        [`%${SECRET}%`],
      ),
    );
    expect(leaked.rows[0]?.n).toBe(0);
    // Tidy up: the automatic blocks of these addresses.
    for (const b of (await superAdmin.get("/v1/security/blocks")).body.data as IpBlock[]) {
      if (attackers.some((ip) => b.network === `${ip}/32`)) await superAdmin.post(`/v1/security/blocks/${b.id}/lift`);
    }
  });
});

describe("SEC-008: a video is published only as the bytes that were checked", () => {
  const VIDEO = (() => {
    const file = Buffer.alloc(4096, 7);
    file.writeUInt32BE(32, 0);
    file.write("ftypisom", 4, "latin1");
    return file;
  })();
  /** Same size as VIDEO, so only a look at the bytes tells them apart. */
  const NOT_VIDEO = Buffer.alloc(VIDEO.length, "<script>alert(1)</script>");

  /** Storage that can stat, read ranges and copy on its own side, like S3. */
  function s3Like(options: { honoursIfMatch: boolean }) {
    const objects = new Map<string, Buffer>();
    const etag = (body: Buffer) => `"${createHash("md5").update(body).digest("hex")}"`;
    const must = (key: string) => {
      const body = objects.get(key);
      if (!body) throw new Error(`no object ${key}`);
      return body;
    };
    /** Runs once, between the checks of the upload and its copy: the attacker's moment. */
    let beforeCopy: (() => void) | undefined;
    const storage: ObjectStorage = {
      put: async (key, body) => void objects.set(key, body),
      get: async (key) => must(key),
      remove: async (key) => void objects.delete(key),
      presignedPutUrl: async (key) => `https://storage.test/${key}`,
      signedGetUrl: async (key) => `https://storage.test/${key}`,
      stat: async (key) => ({ bytes: must(key).length, etag: etag(must(key)) }),
      head: async (key, length) => must(key).subarray(0, length),
      copy: async (from, to, _contentType, ifMatch) => {
        beforeCopy?.();
        beforeCopy = undefined;
        if (options.honoursIfMatch && ifMatch && etag(must(from)) !== ifMatch) throw new SourceChangedError(from);
        objects.set(to, must(from));
      },
    };
    return { storage, objects, swapBeforeCopy: (run: () => void) => void (beforeCopy = run) };
  }

  let donation: Donation;
  beforeAll(async () => {
    donation = (await finance.post("/v1/donations", { donorId: donor.id, donationDate: "2026-08-03", amount: "100" }, key())).body as Donation;
  });

  function upload(objects: Map<string, Buffer>, body: Buffer): DonationMediaJob {
    const mediaId = randomUUID();
    const job: DonationMediaJob = {
      target: "donation",
      key: `quarantine/donations/${donation.id}/mp4/${mediaId}`,
      donationId: donation.id,
      slot: "mp4",
      mediaId,
      caption: null,
      actorId: financeUser.id,
    };
    objects.set(job.key, body);
    return job;
  }
  const published = (job: DonationMediaJob) => `donations/${job.donationId}/media/${job.mediaId}.mp4`;
  const rows = (job: DonationMediaJob) => query("SELECT 1 FROM donation_media WHERE id = $1", [job.mediaId]);

  it("publishes a video that stays as it was uploaded", async () => {
    const { storage, objects } = s3Like({ honoursIfMatch: true });
    setStorage(storage);
    const job = upload(objects, VIDEO);
    expect(await processDonationMedia(job)).toEqual({ accepted: true, mediaId: job.mediaId });
    expect(objects.get(published(job))?.equals(VIDEO)).toBe(true);
    expect(objects.has(job.key)).toBe(false);
    expect(await rows(job)).toHaveLength(1);
  });

  it.each([
    ["storage refuses the copy because the upload changed", true],
    ["storage copies whatever is there now, and the published copy is checked", false],
  ])("publishes nothing when the upload is replaced after the check: %s", async (_name, honoursIfMatch) => {
    const { storage, objects, swapBeforeCopy } = s3Like({ honoursIfMatch });
    setStorage(storage);
    const job = upload(objects, VIDEO);
    swapBeforeCopy(() => objects.set(job.key, NOT_VIDEO));

    const result = await processDonationMedia(job);
    expect(result.accepted).toBe(false);
    expect(objects.has(published(job))).toBe(false);
    expect(objects.has(job.key)).toBe(false);
    expect(await rows(job)).toEqual([]);
  });

  it("refuses a replacement of a different size even when it is a video", async () => {
    const { storage, objects, swapBeforeCopy } = s3Like({ honoursIfMatch: false });
    setStorage(storage);
    const job = upload(objects, VIDEO);
    swapBeforeCopy(() => objects.set(job.key, Buffer.concat([VIDEO, VIDEO])));
    expect((await processDonationMedia(job)).accepted).toBe(false);
    expect(objects.has(published(job))).toBe(false);
    expect(await rows(job)).toEqual([]);
  });

  it("never writes over a published video when the same upload is confirmed again", async () => {
    const { storage, objects } = s3Like({ honoursIfMatch: true });
    setStorage(storage);
    const job = upload(objects, VIDEO);
    await processDonationMedia(job);
    // The upload URL is still valid: a second file arrives at the same key and is confirmed.
    const second = Buffer.from(VIDEO);
    second.fill(9, 64);
    objects.set(job.key, second);
    expect(await processDonationMedia(job)).toEqual({ accepted: true, mediaId: job.mediaId });
    expect(objects.get(published(job))?.equals(VIDEO)).toBe(true);
    expect(objects.has(job.key)).toBe(false);
  });
});
