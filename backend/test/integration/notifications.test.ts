import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Donor, Lookups, NotificationItem, NotificationList, Project } from "@hope/shared";
import { db } from "../../src/db/client";
import { invalidateCatalog } from "../../src/modules/lookups/catalog";
import { notify } from "../../src/modules/notifications/events";
import { startNotificationStream, stopNotificationStream } from "../../src/modules/notifications/stream";
import { flushSecurityEvents } from "../../src/modules/security/monitor";
import { seeAllRecordsInThisFile, app, asOperator, Client, clientFor, makeUser, signIn, type TestUser, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

let admin: Client;
let adminUser: TestUser;
let finance: Client;
let financeUser: TestUser;
let superAdmin: Client;

beforeAll(async () => {
  ({ client: admin, user: adminUser } = await clientFor("admin"));
  ({ client: finance, user: financeUser } = await clientFor("finance"));
  ({ client: superAdmin } = await clientFor("super_admin"));
});

const key = () => ({ "Idempotency-Key": randomUUID() });

async function bell(client: Client, limit = 50): Promise<NotificationList> {
  const res = await client.get(`/v1/notifications?limit=${limit}`);
  expect(res.status).toBe(200);
  return res.body as NotificationList;
}

async function about(client: Client, href: string, kind?: string): Promise<NotificationItem | undefined> {
  return (await bell(client)).data.find((n) => n.href === href && (!kind || n.kind === kind));
}

async function newDonor(client: Client, name = `Donor ${randomUUID().slice(0, 8)}`): Promise<Donor> {
  const res = await client.post("/v1/donors", { phone: uniquePhone(), fullName: name });
  expect(res.status).toBe(201);
  return res.body as Donor;
}

describe("who is notified", () => {
  it("tells administrators about a new donor, with who did it — but not the person who did it", async () => {
    const donor = await newDonor(finance);
    const seen = await about(admin, `/donors/${donor.id}`);
    expect(seen).toMatchObject({
      kind: "donor_created",
      label: "New donor",
      tone: "primary",
      subject: donor.fullName,
      detail: donor.donorCode,
      actorName: "Test finance",
      read: false,
    });
    // Finance hears only about donation forms (migration 0062), a viewer about nothing: both are role data.
    expect(await bell(finance)).toEqual({ enabled: true, data: [], unreadCount: 0, nextCursor: null });
    const { client: viewer } = await clientFor("viewer");
    expect(await bell(viewer)).toEqual({ enabled: false, data: [], unreadCount: 0, nextCursor: null });
    // Nobody hears about their own actions.
    const own = await newDonor(admin);
    expect(await about(admin, `/donors/${own.id}`)).toBeUndefined();
    expect(await about(superAdmin, `/donors/${own.id}`)).toMatchObject({ actorName: "Test admin" });
  });

  it("never shows a super admin's name to anyone else", async () => {
    const donor = await newDonor(superAdmin);
    expect(await about(admin, `/donors/${donor.id}`)).toMatchObject({ kind: "donor_created", actorName: null });
    const { client: otherSuper } = await clientFor("super_admin");
    expect(await about(otherSuper, `/donors/${donor.id}`)).toMatchObject({ actorName: "Test super_admin" });
  });

  it("covers donations, payments and projects, worded from the database", async () => {
    const donor = await newDonor(finance);
    const created = await finance.post("/v1/donations", { donorId: donor.id, donationDate: "2026-08-03", amount: "1500" }, key());
    expect(created.status).toBe(201);
    const donationId = created.body.id as string;
    expect(await about(admin, `/donations/${donationId}`, "donation_created")).toMatchObject({
      subject: donor.fullName,
      amount: "1500.00",
      currency: "PKR",
    });

    const paid = await finance.post(`/v1/donations/${donationId}/payments`, { method: "bank_transfer", amount: "500", paymentDate: "2026-08-04" }, { "Idempotency-Key": randomUUID() });
    expect(paid.status).toBe(201);
    const lookups = (await admin.get("/v1/lookups")).body as Lookups;
    const methodLabel = lookups.paymentMethods.find((m) => m.code === "bank_transfer")?.label;
    expect(await about(admin, `/donations/${donationId}`, "payment_recorded")).toMatchObject({
      label: "Payment received",
      subject: donor.fullName,
      amount: "500.00",
      detail: methodLabel,
    });

    const { client: pm } = await clientFor("project_manager");
    const project = (await pm.post("/v1/projects", { title: "Hand pump, Tharparkar", projectType: "Water" })).body as Project;
    expect(await about(admin, `/projects/${project.id}`)).toMatchObject({ kind: "project_created", subject: project.title, detail: project.projectCode });
  });

  it("records nothing when the change is rolled back", async () => {
    const donor = await newDonor(finance);
    const overpaid = await finance.post(
      "/v1/donations",
      { donorId: donor.id, donationDate: "2026-08-03", amount: "100", payment: { method: "cash", amount: "900", paymentDate: "2026-08-03" } },
      key(),
    );
    expect(overpaid.status).toBe(422);
    expect((await bell(admin)).data.filter((n) => n.kind === "donation_created" && n.subject === donor.fullName)).toEqual([]);
  });

  it("drops the notification of a donor who has since been removed", async () => {
    const donor = await newDonor(finance);
    expect(await about(admin, `/donors/${donor.id}`)).toBeDefined();
    expect((await finance.delete(`/v1/donors/${donor.id}`)).status).toBe(204);
    expect(await about(admin, `/donors/${donor.id}`)).toBeUndefined();
  });
});

describe("security anomalies", () => {
  it("notify super admins when an attack is detected", async () => {
    const attacker = new Client();
    expect((await attacker.post("/v1/auth/login", { email: "' OR 1=1 --", password: "x" })).status).toBe(403);
    await flushSecurityEvents();
    const seen = (await bell(superAdmin)).data.find((n) => n.kind === "anomaly_detected" && n.detail?.startsWith(attacker.ip));
    expect(seen).toMatchObject({ label: "Security anomaly", tone: "danger", subject: "Injection attempt", detail: `${attacker.ip} · High severity`, href: "/admin/anomalies", actorName: null });
    expect((await bell(admin)).data.filter((n) => n.kind === "anomaly_detected")).toEqual([]);
  });

  it("stay hidden from a role subscribed to them without the security permission", async () => {
    await asOperator((c) => c.query("INSERT INTO app.role_notification_kinds (role_code, kind_code) VALUES ('admin', 'anomaly_detected')"));
    invalidateCatalog();
    try {
      await notify(db, { kind: "anomaly_detected", actorId: null, entity: { type: "anomaly", id: randomUUID() }, summary: { anomalyKind: "brute_force", severity: "high", subject: "198.51.100.7" } });
      expect((await bell(superAdmin)).data.some((n) => n.detail === "198.51.100.7 · High severity")).toBe(true);
      expect((await bell(admin)).data.filter((n) => n.kind === "anomaly_detected")).toEqual([]);
    } finally {
      await asOperator((c) => c.query("DELETE FROM app.role_notification_kinds WHERE role_code = 'admin' AND kind_code = 'anomaly_detected'"));
      invalidateCatalog();
    }
  });
});

describe("read and unread", () => {
  it("marks one or all as read, and counts exactly what is unread", async () => {
    const reader = await signIn(await makeUser("admin"));
    expect((await reader.post("/v1/notifications/read-all")).status).toBe(204);
    expect((await bell(reader)).unreadCount).toBe(0);

    const a = await newDonor(finance);
    const b = await newDonor(finance);
    expect((await bell(reader)).unreadCount).toBe(2);
    const first = await about(reader, `/donors/${a.id}`);
    expect((await reader.post(`/v1/notifications/${first?.id}/read`)).status).toBe(204);
    // Marking twice is harmless.
    expect((await reader.post(`/v1/notifications/${first?.id}/read`)).status).toBe(204);
    const after = await bell(reader);
    expect(after.unreadCount).toBe(1);
    expect(after.data.find((n) => n.id === first?.id)?.read).toBe(true);
    expect(after.data.find((n) => n.href === `/donors/${b.id}`)?.read).toBe(false);

    expect((await reader.post("/v1/notifications/read-all")).status).toBe(204);
    const cleared = await bell(reader);
    expect(cleared.unreadCount).toBe(0);
    expect(cleared.data.every((n) => n.read)).toBe(true);
    // Read marks are per person.
    expect((await about(admin, `/donors/${b.id}`))?.read).toBe(false);
  });

  it("pages with a cursor", async () => {
    await newDonor(finance);
    await newDonor(finance);
    const page1 = await bell(admin, 1);
    expect(page1.data).toHaveLength(1);
    expect(page1.nextCursor).toBe(page1.data[0]?.id);
    const page2 = (await admin.get(`/v1/notifications?limit=1&before=${page1.nextCursor}`)).body as NotificationList;
    expect(Number(page2.data[0]?.id)).toBeLessThan(Number(page1.data[0]?.id));
  });

  it("refuses notifications the reader cannot see, and bad ids", async () => {
    const anomaly = (await bell(superAdmin)).data.find((n) => n.kind === "anomaly_detected");
    expect(anomaly).toBeDefined();
    expect((await admin.post(`/v1/notifications/${anomaly?.id}/read`)).status).toBe(404);
    expect((await finance.post(`/v1/notifications/${anomaly?.id}/read`)).status).toBe(404);
    expect((await admin.post("/v1/notifications/abc/read")).status).toBe(422);
    expect((await admin.get("/v1/notifications?limit=500")).status).toBe(422);
  });
});

describe("access", () => {
  it("needs a session", async () => {
    const anonymous = new Client();
    expect((await anonymous.get("/v1/notifications")).status).toBe(401);
    expect((await anonymous.get("/v1/notifications/stream")).status).toBe(401);
    // A write without a session has no CSRF token either: refused before it gets that far.
    expect((await anonymous.post("/v1/notifications/read-all")).status).toBe(403);
  });

  it("belongs to the signed-in person, never to a viewed portal", async () => {
    const view = await superAdmin.post(`/v1/admin/users/${financeUser.id}/impersonate`);
    expect(view.status).toBe(201);
    expect((await superAdmin.get(`/v1/view-as/${view.body.id}/notifications`)).status).toBe(404);
    expect((await superAdmin.get("/v1/notifications")).status).toBe(200);
    await superAdmin.post(`/v1/view-as/${view.body.id}/end`);
  });
});

// ---------- Live stream ------------------------------------------------------

interface Stream {
  received: () => string;
  waitFor: (text: string, ms?: number) => Promise<void>;
  close: () => void;
}

function openStream(port: number, client: Client): Promise<Stream> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const waiters: { text: string; done: () => void }[] = [];
    const req = http.get(
      {
        port,
        path: "/v1/notifications/stream",
        headers: { cookie: [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; "), "x-forwarded-for": client.ip, accept: "text/event-stream" },
      },
      (res) => {
        if (res.statusCode !== 200) return reject(new Error(`stream answered ${res.statusCode}`));
        expect(res.headers["content-type"]).toContain("text/event-stream");
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk;
          for (const w of waiters.filter((x) => buffer.includes(x.text))) {
            waiters.splice(waiters.indexOf(w), 1);
            w.done();
          }
        });
        resolve({
          received: () => buffer,
          waitFor: (text, ms = 5_000) =>
            new Promise<void>((ok, fail) => {
              if (buffer.includes(text)) return ok();
              const timer = setTimeout(() => fail(new Error(`no "${text}" within ${ms} ms; got: ${buffer}`)), ms);
              waiters.push({ text, done: () => { clearTimeout(timer); ok(); } });
            }),
          close: () => req.destroy(),
        });
      },
    );
    req.on("error", (err) => { if (!buffer) reject(err); });
  });
}

describe("live stream", () => {
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    await startNotificationStream();
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    await stopNotificationStream();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("wakes the people allowed to see a new notification, with its id only, once it commits", async () => {
    const adminStream = await openStream(port, admin);
    const financeStream = await openStream(port, finance);
    try {
      await adminStream.waitFor("event: ready");
      await financeStream.waitFor("event: ready");

      const donor = await newDonor(finance);
      const seen = await about(admin, `/donors/${donor.id}`);
      expect(seen).toBeDefined();
      await adminStream.waitFor(`data: {"id":"${seen?.id}"}`);
      // Ids only: never a name.
      expect(adminStream.received()).not.toContain(donor.fullName);

      // Finance caused it and does not receive donor notifications anyway.
      await new Promise((r) => setTimeout(r, 300));
      expect(financeStream.received()).not.toContain("event: notification");
    } finally {
      adminStream.close();
      financeStream.close();
    }
  });

  it("refuses a sixth stream for the same person", async () => {
    const reader = await signIn(adminUser);
    const streams = await Promise.all(Array.from({ length: 5 }, () => openStream(port, reader)));
    try {
      await Promise.all(streams.map((s) => s.waitFor("event: ready")));
      await expect(openStream(port, reader)).rejects.toThrow("stream answered 429");
    } finally {
      for (const s of streams) s.close();
    }
  });
});
