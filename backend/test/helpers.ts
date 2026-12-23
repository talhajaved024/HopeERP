import { randomInt, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { generate as generateTotp, generateSecret } from "otplib";
import request, { type Response } from "supertest";
import {
  COOKIE_CSRF,
  CSRF_HEADER,
  TOTP_STEP_SECONDS,
  TOTP_TOLERANCE_SECONDS,
  type Problem,
  type Project,
  type UserRole,
} from "@hope/shared";
import { createApp } from "../src/app";
import { db, pool } from "../src/db/client";
import { users } from "../src/db/tables";
import { SYSTEM_ACTOR } from "../src/db/tx";
import { encryptField } from "../src/lib/crypto";
import type { ObjectStorage } from "../src/lib/storage";
import pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { invalidateCatalog, requiresMfa } from "../src/modules/lookups/catalog";
import { createUser } from "../src/modules/users/service";

export const ORIGIN = "http://localhost:3200";
export const PASSWORD = "correct horse battery staple 42";

export const app = createApp();

let ipCounter = 0;
/** A fresh client address, so per-IP rate limits never leak between tests. */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

type Method = "get" | "post" | "patch" | "delete";

/** A browser-like client: keeps cookies, sends Origin and the CSRF header on writes. */
export class Client {
  readonly cookies = new Map<string, string>();
  ip = nextIp();
  /** Set to false to exercise the CSRF middleware. */
  sendCsrf = true;
  origin: string | undefined = ORIGIN;

  async send(
    method: Method,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    let req = request(app)[method](path).set("X-Forwarded-For", this.ip);
    if (this.origin) req = req.set("Origin", this.origin);
    if (this.cookies.size > 0) {
      req = req.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const csrf = this.cookies.get(COOKIE_CSRF);
    if (method !== "get" && this.sendCsrf && csrf) req = req.set(CSRF_HEADER, csrf);
    for (const [name, value] of Object.entries(headers)) req = req.set(name, value);

    const res = body === undefined ? await req : await req.send(body as object);
    this.store(res);
    return res;
  }

  get = (path: string) => this.send("get", path);
  post = (path: string, body?: unknown, headers?: Record<string, string>) =>
    this.send("post", path, body ?? {}, headers);
  patch = (path: string, body: unknown) => this.send("patch", path, body);
  delete = (path: string) => this.send("delete", path);

  private store(res: Response): void {
    for (const line of setCookies(res)) {
      const [pair] = line.split(";");
      const eqAt = pair?.indexOf("=") ?? -1;
      if (!pair || eqAt < 0) continue;
      const name = pair.slice(0, eqAt);
      const value = decodeURIComponent(pair.slice(eqAt + 1));
      if (value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
}

export function setCookies(res: Response): string[] {
  const header = res.headers["set-cookie"] as string[] | string | undefined;
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

export function problem(res: Response): Problem {
  expectProblemContentType(res);
  return res.body as Problem;
}

function expectProblemContentType(res: Response): void {
  const type = String(res.headers["content-type"]);
  if (!type.startsWith("application/problem+json")) {
    throw new Error(`Expected application/problem+json, got ${type} (status ${res.status})`);
  }
}

export function slug(res: Response): string {
  return problem(res).type.split("/").pop() ?? "";
}

export interface TestUser {
  id: string;
  email: string;
  role: UserRole;
  password: string;
  totpSecret?: string;
}

/** Creates a staff user. `enrolled` users already have a TOTP secret (skips the enrolment UI). */
export async function makeUser(role: UserRole, options: { enrolled?: boolean } = {}): Promise<TestUser> {
  const email = `${role}-${randomUUID()}@example.org`;
  // Only a super admin (or a database operator) may grant the super admin role: tests create an
  // administrator and promote it as the operator.
  const { id } = await createUser(
    { email, fullName: `Test ${role}`, role: role === "super_admin" ? "admin" : role, password: PASSWORD },
    SYSTEM_ACTOR,
  );
  if (role === "super_admin") await asOperator((db) => db.query("UPDATE app.users SET role = $1 WHERE id = $2", [role, id]));
  const enrolled = options.enrolled ?? (await requiresMfa(role));
  if (!enrolled) return { id, email, role, password: PASSWORD };

  const totpSecret = generateSecret();
  await db.update(users).set({ totpSecretEnc: encryptField(totpSecret) }).where(eq(users.id, id));
  return { id, email, role, password: PASSWORD, totpSecret };
}

/**
 * Lets every role see all records for the rest of this file, and restores the
 * migrations' settings (0043, 0054, 0066) after it. Most suites test money rules and permissions, where one
 * user reads what another recorded; who sees whose records is covered by data-scope.test.ts with
 * the real defaults. Files run one at a time, so this never leaks into another file.
 * Call at the top level of a test file.
 */
export function seeAllRecordsInThisFile(): void {
  beforeAll(async () => {
    await asOperator((db) => db.query("UPDATE app.roles SET data_scope = 'all'"));
    invalidateCatalog();
  });
  afterAll(restoreDefaultScopes);
}

/** Puts every role's data scope back to what the migrations set (0043, 0054, 0066). */
export async function restoreDefaultScopes(): Promise<void> {
  await asOperator((db) =>
    db.query(`UPDATE app.roles SET data_scope = CASE
      WHEN is_super OR code IN ('admin', 'assistant_manager', 'finance') THEN 'all'
      WHEN code = 'project_manager' THEN 'role' ELSE 'own' END`),
  );
  invalidateCatalog();
}

/** Runs `fn` as the database owner (test container superuser): what an operator could do. */
export async function asOperator<T>(fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.TEST_ADMIN_DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Time step (30 s) of the last code handed out per secret: the API accepts each step once. */
const lastStepBySecret = new Map<string, number>();
const STEP_MS = TOTP_STEP_SECONDS * 1000;

/**
 * A code the API will accept: a fresh time step for this secret, as an authenticator app would
 * show. Codes are single-use per step (RFC 6238 §5.2). The API accepts the next step's code
 * TOTP_TOLERANCE_SECONDS before that step begins, so a second sign-in within the same step uses
 * the next step's code once the clock is that close to it; until then it waits.
 */
export async function totp(secret: string): Promise<string> {
  const now = Math.floor(Date.now() / STEP_MS);
  const step = Math.max(now, (lastStepBySecret.get(secret) ?? -1) + 1);
  // Reserved before waiting, so two callers never get the same step.
  lastStepBySecret.set(secret, step);
  // One second inside the window, so the request still lands in it on a slow machine.
  const usableFrom = step * STEP_MS - (TOTP_TOLERANCE_SECONDS - 1) * 1000;
  const wait = usableFrom - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return generateTotp({ secret, epoch: step * TOTP_STEP_SECONDS });
}

/** The step a code was generated for is used up: tests of refused replays use this. */
export function totpStepOf(secret: string): number | undefined {
  return lastStepBySecret.get(secret);
}

/** Signs a user in through the real endpoints (password, then TOTP when required). */
export async function signIn(user: TestUser, client = new Client()): Promise<Client> {
  const login = await client.post("/v1/auth/login", { email: user.email, password: user.password });
  if (login.status !== 200) throw new Error(`login failed: ${login.status}`);
  if (login.body.mfaRequired) {
    if (!user.totpSecret) throw new Error("user needs MFA but has no TOTP secret in the test");
    const mfa = await client.post("/v1/auth/mfa", {
      ticket: login.body.ticket,
      code: await totp(user.totpSecret),
    });
    if (mfa.status !== 200) throw new Error(`mfa failed: ${mfa.status}`);
  }
  return client;
}

export async function clientFor(role: UserRole): Promise<{ client: Client; user: TestUser }> {
  const user = await makeUser(role);
  return { client: await signIn(user), user };
}

let reviewer: Client | undefined;

/** Approves every photo and video waiting for this project, as Manager Operations would (migration 0067). */
export async function approveWaiting(projectId: string): Promise<void> {
  reviewer ??= (await clientFor("admin")).client;
  const waiting = await reviewer.get(`/v1/project-uploads?projectId=${projectId}&limit=100`);
  // Oldest first, the order they were taken in.
  const items = (waiting.body as { data: { id: string }[] }).data.map(({ id }) => ({ id })).reverse();
  if (items.length === 0) return;
  const res = await reviewer.post("/v1/project-uploads/approve", { items });
  if (res.status !== 200) throw new Error(`approving failed: ${res.status} ${JSON.stringify(res.body)}`);
}

/**
 * Allocates a new donation of `amount` to the project. A project may only become funded, in
 * progress or completed with donations allocated to it (shared `checkProjectStatus`).
 */
export async function fundProject(finance: Client, projectId: string, amount = "1000"): Promise<void> {
  const donor = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Funding Donor" });
  const donation = await finance.post(
    "/v1/donations",
    { donorId: donor.body.id, donationDate: "2026-01-05", amount },
    { "Idempotency-Key": randomUUID() },
  );
  const allocation = await finance.post("/v1/allocations", { donationId: donation.body.id, projectId, amount });
  if (allocation.status !== 201) throw new Error(`funding the project failed: ${allocation.status} ${JSON.stringify(allocation.body)}`);
}

/**
 * A project completed the proper way: created as planned with an estimated cost, that cost
 * allocated in full, then moved to completed. `completion` is sent with the status change.
 */
export async function completedProject(
  pm: Client,
  finance: Client,
  overrides: Record<string, unknown> = {},
  completion: Record<string, unknown> = {},
): Promise<Project> {
  const created = await pm.post("/v1/projects", { title: "Completed project", projectType: "Water pump", estimatedCost: "1000", ...overrides });
  if (created.status !== 201) throw new Error(`creating the project failed: ${created.status} ${JSON.stringify(created.body)}`);
  await fundProject(finance, created.body.id as string, String(created.body.estimatedCost));
  const done = await pm.patch(`/v1/projects/${created.body.id}`, { status: "completed", ...completion });
  if (done.status !== 200) throw new Error(`completing the project failed: ${done.status} ${JSON.stringify(done.body)}`);
  return done.body as Project;
}

/** In-memory stand-in for object storage; `objects` is what a real bucket would hold. */
export function memoryStorage(): {
  storage: ObjectStorage;
  objects: Map<string, { body: Buffer; contentType: string; lastModified?: Date }>;
} {
  const objects = new Map<string, { body: Buffer; contentType: string; lastModified?: Date }>();
  const storage: ObjectStorage = {
    async put(key, body, contentType) {
      objects.set(key, { body, contentType, lastModified: new Date() });
    },
    async listKeysOlderThan(prefix, olderThan, max) {
      return [...objects]
        .filter(([key, o]) => key.startsWith(prefix) && (o.lastModified ?? new Date()) < olderThan)
        .map(([key]) => key)
        .slice(0, max);
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) throw new Error(`no object ${key}`);
      return object.body;
    },
    async remove(key) {
      objects.delete(key);
    },
    async presignedPutUrl(key, contentType, bytes, expiresSeconds) {
      return `https://storage.test/${key}?put=1&type=${contentType}&bytes=${bytes}&expires=${expiresSeconds}`;
    },
    async signedGetUrl(key, expiresSeconds, options) {
      return `https://storage.test/${key}?expires=${expiresSeconds}&name=${options?.downloadName ?? ""}`;
    },
  };
  return { storage, objects };
}

/** Raw SQL for assertions (runs as hope_app; search_path = app, public). */
export async function query<T extends Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await pool.query(text, params)).rows as T[];
}

/**
 * A phone number no other test donor has: one active donor per number (migration 0049), and the
 * test files share one database. Pakistani mobile format, so it passes PHONE_REGEX.
 */
let phoneSerial = randomInt(1_000_000);
export function uniquePhone(): string {
  phoneSerial = (phoneSerial + 1) % 10_000_000;
  const digits = String(phoneSerial).padStart(7, "0");
  return `+92 3${String(10 + randomInt(90))} ${digits}`;
}
