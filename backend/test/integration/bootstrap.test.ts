/**
 * The first super admin of a fresh installation (deployment step, owner's rule of 16 Dec 2026):
 * created from an email and a password only, and never a second time.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFirstSuperAdmin } from "../../src/modules/users/bootstrap";
import { HttpProblem } from "../../src/lib/problem";
import { asOperator, query } from "../helpers";

const PASSWORD = "first super admin passphrase 2026";
let hidden: string[] = [];
let created: string | undefined;

async function failure(promise: Promise<unknown>): Promise<HttpProblem> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(HttpProblem);
  return err as HttpProblem;
}

describe("first super admin", () => {
  // Simulate a fresh installation: no active super admin. The operator connection bypasses the
  // role guard (as on a real server); everything is restored afterwards.
  beforeAll(async () => {
    hidden = await asOperator(async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `UPDATE app.users u SET is_active = false FROM app.roles r
         WHERE r.code = u.role AND r.is_super AND u.is_active RETURNING u.id`,
      );
      return rows.map((r) => r.id);
    });
  });
  afterAll(async () => {
    await asOperator(async (db) => {
      if (created) await db.query("UPDATE app.users SET is_active = false WHERE id = $1", [created]);
      if (hidden.length) await db.query("UPDATE app.users SET is_active = true WHERE id = ANY($1::uuid[])", [hidden]);
    });
  });

  it("refuses an invalid email or a weak password, and creates nothing", async () => {
    expect((await failure(createFirstSuperAdmin("not-an-email", PASSWORD))).status).toBe(422);
    const email = `weak-${randomUUID()}@example.org`;
    expect((await failure(createFirstSuperAdmin(email, "short"))).status).toBe(422);
    expect(await query("SELECT 1 FROM app.users WHERE email = $1", [email])).toHaveLength(0);
  });

  it("creates the super admin from an email and a password, with two-step setup still to do", async () => {
    const email = `Owner-${randomUUID()}@Example.org`;
    const user = await createFirstSuperAdmin(email, PASSWORD);
    created = user.id;
    expect(user).toMatchObject({ email: email.toLowerCase(), role: "super_admin", mfaEnrolled: false });

    const [row] = await query<{ has_password: boolean; active: boolean }>(
      "SELECT password_hash IS NOT NULL AS has_password, is_active AS active FROM app.users WHERE id = $1",
      [user.id],
    );
    expect(row).toEqual({ has_password: true, active: true });
  });

  it("never creates a second one", async () => {
    const second = await failure(createFirstSuperAdmin(`second-${randomUUID()}@example.org`, PASSWORD));
    expect(second.status).toBe(409);
    expect(second.detail).toMatch(/already exists/);
  });
});
