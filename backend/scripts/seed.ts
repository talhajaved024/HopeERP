/**
 * npm run db:seed — creates the first admin account from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD.
 * Idempotent: does nothing if a user with that email already exists.
 * The admin sets up their authenticator app (TOTP) at first sign-in.
 */
import { emailSchema } from "@hope/shared";
import { EnvError, getEnv } from "../src/config/env";

try {
  getEnv();
} catch (err) {
  console.error(err instanceof EnvError ? err.message : err);
  process.exit(1);
}

const email = emailSchema.safeParse(process.env.SEED_ADMIN_EMAIL);
const password = process.env.SEED_ADMIN_PASSWORD;
if (!email.success || !password) {
  console.error("Set SEED_ADMIN_EMAIL (a valid email) and SEED_ADMIN_PASSWORD in .env.");
  process.exit(1);
}

const { db, pool } = await import("../src/db/client");
const { SYSTEM_ACTOR } = await import("../src/db/tx");
const { findUserByEmail } = await import("../src/modules/auth/repository");
const { createUser } = await import("../src/modules/users/service");
const { HttpProblem } = await import("../src/lib/problem");

let exitCode = 0;
try {
  if (await findUserByEmail(db, email.data)) {
    console.log("Admin user already exists; nothing to do.");
  } else {
    await createUser(
      // The first account is the super admin (allowed only while none exists).
      { email: email.data, fullName: "System Administrator", role: "super_admin", password },
      SYSTEM_ACTOR,
    );
    console.log("Created the first admin user. Sign in to set up the authenticator app.");
  }
} catch (err) {
  exitCode = 1;
  if (err instanceof HttpProblem) {
    console.error(err.errors?.map((e) => `${e.path}: ${e.message}`).join("\n") ?? err.message);
  } else {
    console.error("Seeding failed:", (err as Error).message);
  }
} finally {
  await pool.end();
}
process.exit(exitCode);
