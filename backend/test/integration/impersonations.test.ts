import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { sweepImpersonations } from "../../src/modules/impersonations/service";
import { seeAllRecordsInThisFile, asOperator, Client, clientFor, makeUser, signIn, uniquePhone } from "../helpers";

// These tests are about money rules and permissions, not who sees whose records (data-scope.test.ts).
seeAllRecordsInThisFile();

const startPath = (id: string) => `/v1/admin/users/${id}/impersonate`;

/** What a database operator (or another super admin) would do. */
const setRole = (id: string, role: string) =>
  asOperator((db) => db.query("UPDATE app.users SET role = $1 WHERE id = $2", [role, id]));

const viewRow = (id: string) =>
  asOperator(async (db) =>
    (await db.query<{ ended_at: Date | null; end_reason: string | null; last_seen_at: Date; expires_at: Date }>(
      "SELECT ended_at, end_reason, last_seen_at, expires_at FROM app.impersonations WHERE id = $1",
      [id],
    )).rows[0],
  );

describe("impersonation", () => {
  it("lets any verified administrator view a lower user's portal, read only", async () => {
    const { client: admin } = await clientFor("admin");
    const target = await makeUser("finance");
    const otherAdmin = await makeUser("admin");
    const superAdmin = await makeUser("super_admin");

    assert.equal((await new Client().post(startPath(target.id))).status, 403);
    const me = (await admin.get("/v1/auth/me")).body;
    assert.equal(me.canImpersonate, true);
    assert.equal(me.superUser, undefined);
    // Never another administrator, and never a super admin.
    assert.equal((await admin.post(startPath(otherAdmin.id))).status, 403);
    assert.equal((await admin.post(startPath(superAdmin.id))).status, 403);
    const { client: financeClient } = await clientFor("finance");
    assert.equal((await financeClient.post(startPath(target.id))).status, 403);

    const created = await admin.post(startPath(target.id));
    assert.equal(created.status, 201);
    assert.equal(created.body.canWrite, false);
    const view = `/v1/view-as/${created.body.id}`;
    const viewMe = (await admin.get(view + "/auth/me")).body;
    assert.equal(viewMe.user.id, target.id);
    assert.deepEqual(viewMe.viewAs, { id: created.body.id, expiresAt: viewMe.viewAs.expiresAt, canWrite: false });
    assert.equal((await admin.get(view + "/donors")).status, 200);
    assert.equal((await admin.get(view + "/admin/users")).status, 403);
    assert.equal((await admin.post(view + "/donors", { phone: uniquePhone(), fullName: "Blocked" })).status, 403);
    assert.equal((await admin.post(view + "/auth/logout-all")).status, 403);

    // Promoting the viewed user to administrator closes the view on the next request.
    await setRole(target.id, "admin");
    assert.equal((await admin.get(view + "/auth/me")).status, 403);
  }, 30_000);

  it("lets a super admin act in any user's portal, recording the super admin as the actor", async () => {
    const { client: admin, user: actor } = await clientFor("super_admin");
    const target = await makeUser("finance");
    const viewer = await makeUser("viewer");
    const otherAdmin = await makeUser("admin");

    const me = (await admin.get("/v1/auth/me")).body;
    assert.equal(me.canImpersonate, true);
    assert.equal(me.superUser, true);
    admin.sendCsrf = false;
    assert.equal((await admin.post(startPath(target.id))).status, 403);
    admin.sendCsrf = true;
    assert.equal((await admin.post(startPath(actor.id))).status, 403);
    assert.equal((await admin.post(startPath(otherAdmin.id))).body.canWrite, true);

    const created = await admin.post(startPath(target.id));
    assert.equal(created.status, 201);
    assert.equal(created.body.canWrite, true);
    assert.equal(created.headers["set-cookie"], undefined);
    const view = `/v1/view-as/${created.body.id}`;
    assert.equal((await admin.get(view + "/auth/me")).body.viewAs.canWrite, true);

    // Writes run with the viewed user's permissions…
    const donor = await admin.post(view + "/donors", { phone: uniquePhone(), fullName: "Entered By Super User" });
    assert.equal(donor.status, 201);
    assert.equal((await admin.post(view + "/projects", {})).status, 403);
    // …but never touch the viewed user's own sign-in, password or sessions.
    assert.equal((await admin.post(view + "/auth/logout-all")).status, 403);
    assert.equal((await admin.post(view + "/auth/change-password", {})).status, 403);
    assert.equal((await admin.get(view + "/auth/sessions")).status, 403);
    // No nested views.
    assert.ok([403, 404].includes((await admin.post(view + startPath(viewer.id).slice(3))).status));

    const rows = await asOperator((db) =>
      db.query("SELECT actor_id, on_behalf_of FROM app.audit_log WHERE table_name = 'donors' AND record_id = $1", [donor.body.id]),
    );
    assert.deepEqual(rows.rows, [{ actor_id: actor.id, on_behalf_of: target.id }]);
    const plain = await admin.post("/v1/donors", { phone: uniquePhone(), fullName: "Entered Directly" });
    const direct = await asOperator((db) =>
      db.query("SELECT actor_id, on_behalf_of FROM app.audit_log WHERE table_name = 'donors' AND record_id = $1", [plain.body.id]),
    );
    assert.deepEqual(direct.rows, [{ actor_id: actor.id, on_behalf_of: null }]);
    const explorer = await admin.get(`/v1/admin/audit?table=donors&recordId=${donor.body.id}`);
    assert.equal(explorer.body.data[0].onBehalfOfId, target.id);
    assert.equal(typeof explorer.body.data[0].onBehalfOfName, "string");

    // The viewed user's own session is independent of the view.
    const owner = await signIn(target);
    assert.equal((await owner.post(startPath(viewer.id))).status, 403);
    assert.equal((await admin.get("/v1/auth/me")).body.user.id, actor.id);
    assert.equal((await admin.post(view + "/end")).status, 204);
    assert.equal((await admin.get(view + "/auth/me")).status, 403);
    assert.equal((await owner.post("/v1/auth/refresh")).status, 204);
    assert.equal((await owner.get("/v1/auth/me")).body.user.id, target.id);
    assert.equal((await viewRow(created.body.id))?.end_reason, "ended");

    const log = await asOperator((db) =>
      db.query("SELECT action, actor_id, new_data FROM app.audit_log WHERE record_id = $1 ORDER BY id", [created.body.id]),
    );
    assert.deepEqual(log.rows.map((r) => r.action), ["IMPERSONATION_STARTED", "IMPERSONATION_ENDED"]);
    assert.ok(log.rows.every((r) => r.actor_id === actor.id && r.new_data.targetId === target.id));
    assert.equal(log.rows[0].new_data.canWrite, true);
    assert.equal(log.rows[1].new_data.reason, "ended");

    // A first-time user who has never signed in can be viewed.
    const offline = await makeUser("finance", { enrolled: false });
    const offlineView = await admin.post(startPath(offline.id));
    const offlineMe = (await admin.get(`/v1/view-as/${offlineView.body.id}/auth/me`)).body;
    assert.equal(offlineMe.user.role, "finance");
    assert.equal(offlineMe.user.mfa, false);

    // Losing the super admin role ends write views at once.
    await setRole(actor.id, "admin");
    assert.equal((await admin.get(`/v1/view-as/${offlineView.body.id}/auth/me`)).status, 403);
    await setRole(actor.id, "super_admin");

    // Signing the super admin out ends their views: the access token they still hold is refused
    // outright, since its sign-in has ended (security audit M1; it used to reach the view check, 403).
    const next = await admin.post(startPath(target.id));
    const beforeLogout = new Client();
    for (const [name, value] of admin.cookies) beforeLogout.cookies.set(name, value);
    await admin.post("/v1/auth/logout");
    assert.equal((await beforeLogout.get(`/v1/view-as/${next.body.id}/auth/me`)).status, 401);
    assert.equal((await admin.get(`/v1/view-as/${next.body.id}/auth/me`)).status, 401);
  }, 30_000);

  it("records how and when every view ended, even when the tab was just closed", async () => {
    const { client: admin, user: actor } = await clientFor("super_admin");
    const target = await makeUser("viewer");
    const start = async () => (await admin.post(startPath(target.id))).body.id as string;

    // Tab closed: no check-in for over 3 minutes → refused, then ended at the last check-in.
    const closed = await start();
    await asOperator((db) => db.query("UPDATE app.impersonations SET last_seen_at = now() - interval '4 minutes' WHERE id = $1", [closed]));
    assert.equal((await admin.get(`/v1/view-as/${closed}/auth/me`)).status, 403);

    // Time limit reached while the tab was still open.
    const expired = await start();
    await asOperator((db) => db.query("UPDATE app.impersonations SET expires_at = now() - interval '10 seconds' WHERE id = $1", [expired]));

    // Still open and in use: every request through the view counts as a check-in.
    const open = await start();
    await asOperator((db) => db.query("UPDATE app.impersonations SET last_seen_at = now() - interval '2 minutes' WHERE id = $1", [open]));
    assert.equal((await admin.get(`/v1/view-as/${open}/auth/me`)).status, 200);

    await sweepImpersonations();
    const closedRow = await viewRow(closed);
    assert.equal(closedRow?.end_reason, "closed");
    assert.equal(closedRow?.ended_at?.getTime(), closedRow?.last_seen_at.getTime());
    const expiredRow = await viewRow(expired);
    assert.equal(expiredRow?.end_reason, "expired");
    assert.equal(expiredRow?.ended_at?.getTime(), expiredRow?.expires_at.getTime());
    assert.equal((await viewRow(open))?.ended_at, null);

    // The administrator signs out with the tab still open → revoked.
    await admin.post("/v1/auth/logout");
    await sweepImpersonations();
    assert.equal((await viewRow(open))?.end_reason, "revoked");

    const log = await asOperator((db) =>
      db.query("SELECT record_id, actor_id, new_data FROM app.audit_log WHERE action = 'IMPERSONATION_ENDED' AND record_id = ANY($1)", [[closed, expired, open]]),
    );
    const reasons = Object.fromEntries(log.rows.map((r) => [r.record_id, r.new_data.reason]));
    assert.deepEqual(reasons, { [closed]: "closed", [expired]: "expired", [open]: "revoked" });
    assert.ok(log.rows.every((r) => r.actor_id === actor.id));
    // A second sweep finds nothing new.
    await sweepImpersonations();
    const again = await asOperator((db) =>
      db.query("SELECT count(*)::int AS n FROM app.audit_log WHERE action = 'IMPERSONATION_ENDED' AND record_id = ANY($1)", [[closed, expired, open]]),
    );
    assert.equal(again.rows[0].n, 3);
  }, 30_000);
});
