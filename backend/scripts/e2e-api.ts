/**
 * API for the browser end-to-end tests (front-end/e2e). Self-contained and disposable:
 *   - starts its OWN PostgreSQL container and applies the real migrations — the development
 *     database and its accounts are never touched;
 *   - seeds one test user per role (TOTP already enrolled for every role that requires it) with a random
 *     password, and writes them to front-end/e2e/.auth/users.json (git-ignored) for the tests;
 *   - keeps documents in memory and stubs the PDF renderer, so no object storage is needed.
 *
 * Started by Playwright (`webServer` in front-end/playwright.config.ts); not for manual use.
 */
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { migrate } from "./lib/migrator";
import { setDevelopmentRolePasswords } from "./lib/dev-roles";

const CONTAINER = "hope-e2e-postgres";
const IMAGE = process.env.PG_TEST_IMAGE ?? "postgres:18";
const DATABASE = "hope_e2e";
const API_PORT = Number(process.env.E2E_API_PORT ?? 8190);
const PORTAL_ORIGIN = process.env.E2E_PORTAL_ORIGIN ?? "http://localhost:3190";
const USERS_FILE = path.resolve(import.meta.dirname, "../../front-end/e2e/.auth/users.json");
/**
 * Every email the test API sends, one JSON object per line ({ to, subject, text }), so a browser
 * test can follow a link from it (staff invitation, password reset). Emptied at start-up.
 */
const OUTBOX_FILE = path.resolve(import.meta.dirname, "../../front-end/e2e/.auth/outbox.jsonl");
/** Every WhatsApp message the stack "sends": one JSON line each ({from, to, caption, fileName, files, idempotencyKey}). */
const WHATSAPP_OUTBOX_FILE = path.resolve(import.meta.dirname, "../../front-end/e2e/.auth/whatsapp-outbox.jsonl");

const docker = (args: string[]) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function removeContainer(): void {
  try {
    docker(["rm", "-f", CONTAINER]);
  } catch {
    /* not running */
  }
}

// A previous run may have been killed before it could clean up.
removeContainer();
docker(["run", "-d", "--name", CONTAINER, "-e", "POSTGRES_PASSWORD=postgres", "-e", `POSTGRES_DB=${DATABASE}`, "-p", "127.0.0.1::5432", IMAGE]);
const port = Number(docker(["port", CONTAINER, "5432/tcp"]).split("\n")[0]?.split(":").pop());

const adminUrl = `postgres://postgres:postgres@127.0.0.1:${port}/${DATABASE}`;
for (let attempt = 0; ; attempt++) {
  const probe = new pg.Client({ connectionString: adminUrl });
  try {
    await probe.connect();
    await probe.query("SELECT 1");
    await probe.end();
    break;
  } catch (err) {
    await probe.end().catch(() => undefined);
    if (attempt > 180) throw err;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
await migrate(adminUrl);
// The bootstrap creates the login roles without passwords; this throwaway database gets the dev ones.
await setDevelopmentRolePasswords(adminUrl);

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
Object.assign(process.env, {
  NODE_ENV: "development",
  LOG_LEVEL: "warn",
  PORT: String(API_PORT),
  DATABASE_URL: `postgres://hope_app:hope_app_dev@127.0.0.1:${port}/${DATABASE}`,
  CORS_ORIGINS: PORTAL_ORIGIN,
  PORTAL_URL: PORTAL_ORIGIN,
  COOKIE_SECRET: randomBytes(32).toString("hex"),
  PASSWORD_PEPPER: randomBytes(32).toString("hex"),
  FIELD_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  JWT_PUBLIC_KEY: publicKey.export({ type: "spki", format: "pem" }).toString(),
  HIBP_CHECK: "false",
});
for (const name of ["VALKEY_URL", "JWT_PRIVATE_KEY_FILE", "JWT_PUBLIC_KEY_FILE", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY", "SMTP_URL", "GMAIL_USER", "GMAIL_APP_PASSWORD", "WHATSAPP_API_KEY", "whatsapp_api_key", "WHATSAPP_API_URL", "CLAMAV_URL"]) {
  delete process.env[name];
}

// Imported only now: the modules read the environment prepared above.
const { eq } = await import("drizzle-orm");
const { generateSecret } = await import("otplib");
const { createApp } = await import("../src/app");
const { db, pool } = await import("../src/db/client");
const { users } = await import("../src/db/tables");
const { SYSTEM_ACTOR } = await import("../src/db/tx");
const { setPdfRenderer } = await import("../src/lib/browser-pool");
const { encryptField } = await import("../src/lib/crypto");
const { setMailer } = await import("../src/lib/mailer");
const { problemFromWhatix, setWhatsappSender } = await import("../src/lib/whatsapp");
const { setStorage } = await import("../src/lib/storage");
const { createUser } = await import("../src/modules/users/service");
const { requiresMfa } = await import("../src/modules/lookups/catalog");

const objects = new Map<string, Buffer>();
// Browser uploads never reach this stack (tests answer the PUT themselves), so a vendor image or a
// payment proof is read back as a plain picture, or as a small PDF when a PDF was announced: saving
// the form then checks and publishes it as usual.
const sharp = (await import("sharp")).default;
const vendorUpload = await sharp({ create: { width: 800, height: 500, channels: 3, background: { r: 20, g: 120, b: 110 } } }).jpeg().toBuffer();
const pdfUpload = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
// The first bytes of an iPhone's file. Converting is stood in for below: this machine may have no FFmpeg.
const phoneVideo = Buffer.concat([Buffer.from("\0\0\0\x14ftypqt  "), Buffer.alloc(64)]);
const poster = await sharp({ create: { width: 1280, height: 720, channels: 3, background: { r: 30, g: 60, b: 110 } } }).png().toBuffer();
const { POSTER_FILE, setVideoConverter, VIDEO_FILE } = await import("../src/lib/video");
setVideoConverter({
  convert: async (_input, _container, dir) => {
    writeFileSync(path.join(dir, VIDEO_FILE), "e2e video");
    writeFileSync(path.join(dir, POSTER_FILE), poster);
    return { widthPx: 1280, heightPx: 720, durationSeconds: 42 };
  },
});
const pdfKeys = new Set<string>();
const uploaded = (key: string) =>
  key.startsWith("quarantine/project-uploads/") ? (key.includes("/video/") ? phoneVideo : vendorUpload) : key.startsWith("quarantine/vendors/") || key.startsWith("quarantine/proofs/") ? (pdfKeys.has(key) ? pdfUpload : vendorUpload) : undefined;
setStorage({
  put: async (key, body) => void objects.set(key, body),
  get: async (key) => {
    const body = objects.get(key) ?? uploaded(key);
    if (!body) throw new Error(`no object ${key}`);
    return body;
  },
  remove: async (key) => void objects.delete(key),
  presignedPutUrl: async (key, contentType) => {
    if (contentType === "application/pdf") pdfKeys.add(key);
    return `${PORTAL_ORIGIN}/e2e-storage/${key}`;
  },
  signedGetUrl: async (key) => `${PORTAL_ORIGIN}/e2e-storage/${key}`,
});
setPdfRenderer(async (html) => Buffer.from(`%PDF-e2e\n${html}`));
mkdirSync(path.dirname(OUTBOX_FILE), { recursive: true });
writeFileSync(OUTBOX_FILE, "");
setMailer({
  send: async (mail) => appendFileSync(OUTBOX_FILE, JSON.stringify({ to: mail.to, subject: mail.subject, text: mail.text }) + "\n"),
});
// A stand-in for the Whatix service: never the real one. Like Whatix, a repeated Idempotency-Key
// answers with the first result. A caption containing "e2e:limit", "e2e:offline" or "e2e:failed"
// makes it answer as Whatix does in those cases, so the portal's error states can be tested.
writeFileSync(WHATSAPP_OUTBOX_FILE, "");
const whatsappSent = new Map<string, string>();
setWhatsappSender({
  async send(message) {
    const fake = (status: number, body: object, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
    if (message.text.includes("e2e:limit")) throw await problemFromWhatix(fake(429, { error: "Limit" }, { "retry-after": "120" }));
    if (message.text.includes("e2e:offline")) throw await problemFromWhatix(fake(503, { error: "Not connected" }, { "retry-after": "60" }));
    if (message.text.includes("e2e:failed")) throw await problemFromWhatix(fake(502, { status: "failed" }));
    const earlier = whatsappSent.get(message.idempotencyKey);
    if (earlier) return { id: earlier, status: "sent", replayed: true };
    const id = `e2e-${randomBytes(6).toString("hex")}`;
    whatsappSent.set(message.idempotencyKey, id);
    appendFileSync(
      WHATSAPP_OUTBOX_FILE,
      JSON.stringify({
        from: message.from ?? null,
        to: message.to,
        caption: message.text,
        fileName: message.attachments[0]?.type === "document" ? message.attachments[0].filename : null,
        files: message.attachments.map((a) => ({ type: a.type, caption: "caption" in a ? (a.caption ?? null) : null })),
        idempotencyKey: message.idempotencyKey,
      }) + "\n",
    );
    return { id, status: "sent", replayed: false };
  },
  numbers: async () => [
    { id: "Hope_club_ads", name: "Hope club ads", isDefault: true, ready: true, peopleRemaining: 88, resetAt: new Date(Date.now() + 86_400_000).toISOString() },
    { id: "HOPE_OPERATIONS", name: "HOPE OPERATIONS", isDefault: false, ready: true, peopleRemaining: 150, resetAt: null },
    { id: "E2E_OFFLINE", name: "E2E offline number", isDefault: false, ready: false, peopleRemaining: 150, resetAt: null },
  ],
});

const password = `e2e ${randomBytes(12).toString("base64url")} pass`;
const seeded: Record<
  string,
  { email: string; password: string; totpSecret?: string; donorId?: string; donorCode?: string; setupCode?: string; phone?: string; vendorId?: string; vendorCode?: string; projectId?: string }
> = {};
// One account per role. `admin` is the super admin (created first: the database allows a system
// action to create the first super admin only); `regular_admin` is an administrator who is not.
const ACCOUNTS = [
  { key: "admin", role: "super_admin", name: "E2E admin" },
  { key: "finance", role: "finance", name: "E2E finance" },
  { key: "project_manager", role: "project_manager", name: "E2E project manager" },
  { key: "viewer", role: "viewer", name: "E2E viewer" },
  { key: "regular_admin", role: "admin", name: "E2E regular admin" },
];
for (const { key, role, name } of ACCOUNTS) {
  const email = `e2e-${key.replace("_", "-")}@hopeclub.test`;
  const { id } = await createUser({ email, fullName: name, role, password }, SYSTEM_ACTOR);
  seeded[key] = { email, password };
  if (await requiresMfa(role)) {
    const totpSecret = generateSecret();
    await db.update(users).set({ totpSecretEnc: encryptField(totpSecret) }).where(eq(users.id, id));
    seeded[key].totpSecret = totpSecret;
  }
}
// Donor portal accounts (migrations 0030 and 0046). Every entry signs in with `password`.
{
  const { hashPassword } = await import("../src/lib/crypto");
  const { emailLookup, mailboxLookup, phoneLookup } = await import("../src/modules/donors/contacts");
  const accounts = await import("../src/modules/donor-portal/repository");
  const access = await import("../src/modules/donor-access/service");
  const passwordHash = await hashPassword(password);
  const phoneOf = (phone: string) => ({ phoneEnc: encryptField(phone), phoneHash: phoneLookup(phone) });
  const confirmedAccount = (fullName: string, email: string) =>
    accounts.insertAccount(db, {
      fullName,
      emailEnc: encryptField(email),
      emailHash: emailLookup(email),
      mailboxHash: mailboxLookup(email),
      passwordHash,
      googleSub: null,
      verified: true,
    });

  // `donor`: confirmed, linked to a donor record with a phone number: the whole portal works.
  {
    const email = "e2e-donor@hopeclub.test";
    const donor = await accounts.insertDonor(db, {
      fullName: "E2E Donor",
      emailEnc: encryptField(email),
      emailHash: emailLookup(email),
      ...phoneOf("0300 1110001"),
    });
    const account = await confirmedAccount("E2E Donor", email);
    await accounts.updateAccount(db, account.id, { donorId: donor.id });
    seeded.donor = { email, password, donorId: donor.id, donorCode: donor.donorCode };
  }
  // `donorNeedsPhone`: confirmed but matched no record: the portal asks for the phone number
  // first. A number no record has (`phone`) makes a new donor record and links it.
  {
    const email = "e2e-donor-new@hopeclub.test";
    await confirmedAccount("E2E New Donor", email);
    seeded.donorNeedsPhone = { email, password, phone: "0300 1110002" };
  }
  // `donorNewRecord`: the same as `donorNeedsPhone`, for the other outcome in the same run: its
  // `phone` is a number nobody has, so typing it creates a donor record (FE-001 review).
  {
    const email = "e2e-donor-fresh@hopeclub.test";
    await confirmedAccount("E2E Fresh Donor", email);
    seeded.donorNewRecord = { email, password, phone: "0300 1110005" };
  }
  // Staff-added records belong to whoever added them: here `regular_admin` (own records only), so
  // a browser test confirms links and gives codes as that account and keeps the super admin's five
  // sign-ins per 15 minutes for the tests that need it (FE-001 review).
  const { donors: donorTable } = await import("../src/db/tables");
  const [regularAdmin] = await db.select({ id: users.id }).from(users).where(eq(users.email, seeded.regular_admin!.email)).limit(1);
  const ownedByRegularAdmin = (id: string) => db.update(donorTable).set({ createdBy: regularAdmin!.id }).where(eq(donorTable.id, id));

  // `donorLinkTarget`: a staff-added record (no account) whose number another account can type:
  // the account then waits for staff to confirm. `donorNeedsPhone` typing this number shows it.
  {
    const target = await accounts.insertDonor(db, { fullName: "E2E Staff-added Donor", emailEnc: null, emailHash: null, ...phoneOf("0300 1110003") });
    await ownedByRegularAdmin(target.id);
    seeded.donorLinkTarget = { email: "", password: "", donorId: target.id, donorCode: target.donorCode, phone: "0300 1110003" };
  }
  // `donorSetup`: a staff-added record with a live setup code and no account yet: /donor/setup
  // with `donorCode` and `setupCode` creates the account (it then signs in with the Donor ID).
  {
    const record = await accounts.insertDonor(db, { fullName: "E2E Code Donor", emailEnc: null, emailHash: null, ...phoneOf("0300 1110004") });
    await ownedByRegularAdmin(record.id);
    const issued = await access.issueCode(record.id, { id: regularAdmin!.id, ip: null });
    seeded.donorSetup = { email: "", password: "", donorId: record.id, donorCode: record.donorCode, setupCode: issued.code };
  }
}
// Vendors (migration 0067). `vendor` signs in with `vendorCode` and `password`, and has one project;
// `vendorSetup` has a live setup code and no account yet.
{
  const { hashPassword } = await import("../src/lib/crypto");
  const { vendorAccounts } = await import("../src/db/tables");
  const { createVendor } = await import("../src/modules/vendors/service");
  const { issueCode } = await import("../src/modules/vendors/portal-access");
  const { createProject } = await import("../src/modules/projects/service");
  const [manager] = await db.select({ id: users.id }).from(users).where(eq(users.email, seeded.regular_admin!.email)).limit(1);
  const actor = { id: manager!.id, ip: null };
  const { vendor } = await createVendor({ name: "E2E Vendor", phone: "0300 1110021" }, actor);
  await db.insert(vendorAccounts).values({ vendorId: vendor.id, passwordHash: await hashPassword(password) });
  const { projectCreateSchema } = await import("@hope/shared");
  const { project } = await createProject(projectCreateSchema.parse({ title: "Water pump", projectType: "Water pump", vendorId: vendor.id }), actor);
  seeded.vendor = { email: "", password, vendorId: vendor.id, vendorCode: vendor.vendorCode, projectId: project.id };
  const { vendor: fresh } = await createVendor({ name: "E2E Code Vendor", phone: "0300 1110022" }, actor);
  seeded.vendorSetup = { email: "", password: "", vendorId: fresh.id, vendorCode: fresh.vendorCode, setupCode: (await issueCode(fresh.id, actor)).code };
}
mkdirSync(path.dirname(USERS_FILE), { recursive: true });
writeFileSync(USERS_FILE, JSON.stringify(seeded, null, 2));

// ---------- Load-test mode (backend/load, `npm run load:api`) -------------------------------
// LOAD_USERS=n adds n more accounts with ready-made sessions and a realistic amount of data.
// Sessions are minted here rather than through /auth/login because the login rate limits
// (rightly) stop 200 sign-ins from one address; every other protection stays on, including the
// per-user request limit, which is why each virtual user gets an account of its own.
const loadUsers = Number(process.env.LOAD_USERS ?? 0);
if (loadUsers > 0) {
  const { randomUUID } = await import("node:crypto");
  const { hashPassword } = await import("../src/lib/crypto");
  const { signAccess } = await import("../src/lib/tokens");
  const { refreshSessions } = await import("../src/db/tables");
  const { sha256 } = await import("../src/lib/crypto");
  const { issueCsrfToken } = await import("../src/middleware/csrf");

  const passwordHash = await hashPassword(password);
  const sessions: { role: string; accessToken: string; csrf: string }[] = [];
  for (let i = 0; i < loadUsers; i++) {
    // A realistic mix: 1 in 50 an administrator (bell + live stream), about 1 in 5 finance
    // (writes), the rest read.
    const role = i % 50 === 0 ? "admin" : i % 5 === 0 ? "finance" : "viewer";
    const [row] = await db
      .insert(users)
      .values({ email: `load-${i}@hopeclub.test`, fullName: `Load user ${i}`, role, passwordHash })
      .returning({ id: users.id });
    // A real session family behind the token, as a sign-in creates: the API honours an access
    // token only while its session is live (security audit M1).
    const sid = randomUUID();
    await db.insert(refreshSessions).values({
      userId: row!.id,
      familyId: sid,
      tokenHash: sha256(randomUUID()),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      userAgent: "load-test",
      ipAddress: null,
    });
    sessions.push({
      role,
      accessToken: await signAccess({ sub: row!.id, role, sid, mfa: true }), // every role requires two-step (migration 0029)
      csrf: issueCsrfToken(),
    });
  }
  const sessionsFile = path.resolve(import.meta.dirname, "../load/.sessions.json");
  writeFileSync(sessionsFile, JSON.stringify(sessions));

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  // The money triggers (payments → donation totals, allocation limits) name their tables without
  // a schema, as the application roles' search path does.
  await admin.query("SET search_path = app, public");
  await admin.query(`
    INSERT INTO app.donors (donor_code, full_name, city, country)
    SELECT 'LD-' || lpad(g::text, 6, '0'), 'Load Donor ' || g, 'Lahore', 'PK'
    FROM generate_series(1, 5000) AS g`);
  await admin.query(`
    INSERT INTO app.donations (donor_id, donation_date, amount, currency)
    SELECT d.id, current_date - (random() * 300)::int, 1000 + (random() * 100000)::int, 'PKR'
    FROM app.donors d CROSS JOIN generate_series(1, 4) WHERE d.donor_code LIKE 'LD-%'`);
  await admin.query(`
    INSERT INTO app.projects (project_code, project_type, title, status)
    SELECT 'LP-' || lpad(g::text, 4, '0'), 'Water pump', 'Load project ' || g, 'in_progress' FROM generate_series(1, 300) AS g`);
  // Money moved on most donations, so the payments, receipts and project-funding screens are
  // measured on real volumes (empty tables would flatter them): 15,000 payments (a third settle
  // the donation in full), 10,000 allocations spread over the projects, a receipt per paid donation.
  await admin.query(`
    INSERT INTO app.payments (donation_id, method, amount, payment_date)
    SELECT d.id, 'cash', CASE WHEN d.n % 3 = 0 THEN d.amount ELSE round(d.amount / 2, 2) END, d.donation_date
    FROM (SELECT id, amount, donation_date, row_number() OVER (ORDER BY id) AS n FROM app.donations) d
    WHERE d.n <= 15000`);
  await admin.query(`
    INSERT INTO app.donation_allocations (donation_id, project_id, amount)
    SELECT d.id, p.id, least(round(d.amount / 10, 2), 1000)
    FROM (SELECT id, amount, row_number() OVER (ORDER BY id) AS n FROM app.donations) d
    JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS k FROM app.projects) p ON p.k = d.n % 300
    WHERE d.n <= 10000`);
  await admin.query(`
    INSERT INTO app.receipts (receipt_no, donation_id, amount, currency, storage_key, sha256)
    SELECT app.next_receipt_no(), d.id, d.amount, d.currency, 'load/' || d.id, '\\x00'::bytea
    FROM app.donations d WHERE d.status = 'paid'`);
  // About three months of notifications at a busy club's pace, for the bell's queries.
  await admin.query(`
    INSERT INTO app.notifications (kind, created_at, entity_type, entity_id, summary)
    SELECT 'donor_created', now() - (g || ' minutes')::interval, 'donor', d.id, jsonb_build_object('subject', d.full_name, 'code', d.donor_code)
    FROM generate_series(1, 50000) AS g
    JOIN app.donors d ON d.donor_code = 'LD-' || lpad((1 + g % 5000)::text, 6, '0')`);
  await admin.query("SELECT app.refresh_dashboard()");
  await admin.query("ANALYZE");
  await admin.end();
  console.warn(
    `load mode: ${loadUsers} sessions, 5,000 donors, 20,000 donations, 15,000 payments, about 5,000 receipts, 300 projects, 10,000 allocations, 50,000 notifications`,
  );
}

// Live notifications, as server.ts starts them.
const { startNotificationStream, stopNotificationStream } = await import("../src/modules/notifications/stream");
await startNotificationStream();

const server = createApp().listen(API_PORT, () => console.warn(`e2e API on :${API_PORT} (database container ${CONTAINER})`));
// The same connection timeouts as server.ts. Node's default keep-alive (5 s) is shorter than a
// person's pause between pages, so every page view would open a new connection; under load
// that reconnect storm, not the API, was what failed.
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 65_000;

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await stopNotificationStream();
  server.close();
  await pool.end().catch(() => undefined);
  removeContainer();
  process.exit(0);
}
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => void stop());
