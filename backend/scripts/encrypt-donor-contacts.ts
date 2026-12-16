/**
 * npm run db:encrypt-donor-contacts — step 2 of the donor contact encryption (migrations
 * 0013 → this → 0016). Encrypts the email and phone of every existing donor into the new
 * columns and clears the plain ones. Idempotent: run it as often as you like; once 0016 has
 * dropped the plain columns there is nothing left to do.
 */
import { sql } from "drizzle-orm";
import { EnvError, getEnv } from "../src/config/env";

try {
  getEnv();
} catch (err) {
  console.error(err instanceof EnvError ? err.message : err);
  process.exit(1);
}

const { db, pool } = await import("../src/db/client");
const { withAuditTx, SYSTEM_ACTOR } = await import("../src/db/tx");
const { sealContacts } = await import("../src/modules/donors/contacts");

const BATCH = 500;
let exitCode = 0;
try {
  const columns = await db.execute<{ column_name: string }>(sql`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'app' AND table_name = 'donors' AND column_name IN ('email', 'phone')`);
  if (columns.rows.length === 0) {
    console.log("Donor contacts are already encrypted; nothing to do.");
  } else {
    let total = 0;
    for (;;) {
      const done = await withAuditTx(SYSTEM_ACTOR, async (tx) => {
        // Every audit row written here is tagged ENCRYPT (migration 0004's app.audit_action).
        await tx.execute(sql`SELECT set_config('app.audit_action', 'ENCRYPT', true)`);
        const batch = await tx.execute<{ id: string; email: string | null; phone: string | null }>(sql`
          SELECT id, email::text AS email, phone FROM app.donors
          WHERE email IS NOT NULL OR phone IS NOT NULL
          ORDER BY id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`);
        for (const donor of batch.rows) {
          const sealed = sealContacts({ email: donor.email, phone: donor.phone });
          await tx.execute(sql`
            UPDATE app.donors
            SET email_enc = ${sealed.emailEnc ?? null}, email_hash = ${sealed.emailHash ?? null},
                phone_enc = ${sealed.phoneEnc ?? null}, phone_hash = ${sealed.phoneHash ?? null},
                email = NULL, phone = NULL
            WHERE id = ${donor.id}`);
        }
        return batch.rows.length;
      });
      total += done;
      if (done < BATCH) break;
    }
    console.log(`Encrypted the contact details of ${total} donor(s). Now run \`npm run db:migrate\` again.`);
  }
} catch (err) {
  exitCode = 1;
  console.error("Encrypting donor contacts failed:", (err as Error).message);
} finally {
  await pool.end();
}
process.exit(exitCode);
