/**
 * Creates the first super admin on a fresh installation, from an email and a password. Production:
 *
 *   read -rsp 'Password: ' pw; echo
 *   printf '%s' "$pw" | docker compose … run --rm -T api dist/create-super-admin.js admin@example.org; unset pw
 *
 * The email is the only argument. The password is read from standard input, so it never appears
 * on a command line (`ps`), in the settings file, in Docker's records or in shell history. Refuses
 * when a super admin already exists. Everyone else is invited from Users after the first sign-in.
 * Local: `npm run db:create-super-admin -- <email>` (type the password, then Ctrl+D / Ctrl+Z Enter).
 */
import { EnvError, getEnv } from "../src/config/env";

try {
  getEnv();
} catch (err) {
  console.error(err instanceof EnvError ? err.message : err);
  process.exit(1);
}

const email = process.argv[2];
if (!email || process.argv.length > 3) {
  console.error("Usage: create-super-admin <email>   (the password is read from standard input)");
  process.exit(2);
}

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
// Only a trailing line break is removed: spaces inside or around a passphrase are part of it.
const password = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
if (password.length === 0) {
  console.error("No password on standard input.");
  process.exit(2);
}

const { pool } = await import("../src/db/client");
const { createFirstSuperAdmin } = await import("../src/modules/users/bootstrap");
const { HttpProblem } = await import("../src/lib/problem");

let exitCode = 0;
try {
  const user = await createFirstSuperAdmin(email, password);
  console.log(`Super admin created: ${user.email}. Sign in at the portal to set up two-step verification.`);
} catch (err) {
  exitCode = 1;
  if (err instanceof HttpProblem) {
    console.error(err.errors?.map((e) => e.message).join("\n") || err.detail || err.message);
  } else {
    console.error("Failed:", (err as Error).message);
  }
} finally {
  await pool.end();
}
process.exit(exitCode);
