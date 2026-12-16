/**
 * npm run db:rehash-donor-phones — step 2 of "one active donor per phone number" (migrations
 * 0046, 0047 → this → 0048, 0049). Recomputes every donor's phone blind index in the canonical
 * form (`canonicalPhone` in src/modules/donors/contacts.ts), so "0300 1234567" and
 * "+92 300 1234567" become the same number. Idempotent: run it as often as you like.
 *
 * Active donors that share a number are listed by Donor ID and left as they are (owner's
 * decision, 16 Dec 2026: the rule applies from now on). Migration 0048 marks them
 * `phone_shared_before_rule`. Recording the step as done lets migration 0048 continue.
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
const { decryptField } = await import("../src/lib/crypto");
const { phoneLookup } = await import("../src/modules/donors/contacts");

const STEP = "donor_phone_hash_v2";
let exitCode = 0;
try {
  const table = await db.execute(sql`
    SELECT 1 FROM information_schema.tables WHERE table_schema = 'app' AND table_name = 'data_backfills'`);
  if (table.rows.length === 0) {
    console.log("Table app.data_backfills does not exist yet. Run `npm run db:migrate` first.");
    exitCode = 1;
  } else {
    const rows = await db.execute<{ id: string; phone_enc: Buffer; phone_hash: Buffer | null }>(sql`
      SELECT id, phone_enc, phone_hash FROM app.donors WHERE phone_enc IS NOT NULL ORDER BY created_at, id`);
    let changed = 0;
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.audit_action', 'DONOR_PHONES_REHASHED', true)`);
      for (const row of rows.rows) {
        const hash = phoneLookup(decryptField(row.phone_enc));
        if (row.phone_hash && Buffer.compare(Buffer.from(row.phone_hash), hash) === 0) continue;
        await tx.execute(sql`UPDATE app.donors SET phone_hash = ${hash} WHERE id = ${row.id}::uuid`);
        changed += 1;
      }
    });
    console.log(`Checked ${rows.rows.length} phone number(s); re-indexed ${changed}.`);

    const shared = await db.execute<{ codes: string[] }>(sql`
      SELECT array_agg(donor_code ORDER BY donor_code) AS codes
      FROM app.donors WHERE deleted_at IS NULL AND phone_hash IS NOT NULL
      GROUP BY phone_hash HAVING count(*) > 1`);
    if (shared.rows.length > 0) {
      console.log(
        `${shared.rows.length} phone number(s) are on more than one active donor record. They are kept as they are` +
          " (the rule applies to new and changed numbers only):\n  " +
          shared.rows.map((r) => r.codes.join(", ")).join("\n  "),
      );
    }
    await db.execute(sql`INSERT INTO app.data_backfills (name) VALUES (${STEP}) ON CONFLICT (name) DO NOTHING`);
    console.log("Done. Now run `npm run db:migrate` again.");
  }
} catch (err) {
  exitCode = 1;
  console.error("Re-indexing the donor phone numbers failed:", (err as Error).message);
} finally {
  await pool.end();
}
process.exit(exitCode);
