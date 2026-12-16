/**
 * npm run db:backfill-donor-mailboxes — step 2 of "one donor account per mailbox" (migrations
 * 0038 → this → 0039, 0040). Fills donor_accounts.mailbox_hash for accounts created before the
 * column existed. Idempotent: run it as often as you like.
 *
 * Two existing accounts for one mailbox (say a.b@gmail.com and ab@gmail.com) cannot both get the
 * hash. They are listed by id and left untouched, for a person to decide which one stays.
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
const { mailboxLookup } = await import("../src/modules/donors/contacts");

let exitCode = 0;
try {
  const column = await db.execute(sql`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'app' AND table_name = 'donor_accounts' AND column_name = 'mailbox_hash'`);
  if (column.rows.length === 0) {
    console.log("donor_accounts.mailbox_hash does not exist yet. Run `npm run db:migrate` first.");
    exitCode = 1;
  } else {
    const pending = await db.execute<{ id: string; email_enc: Buffer }>(sql`
      SELECT id, email_enc FROM app.donor_accounts WHERE mailbox_hash IS NULL ORDER BY created_at, id`);
    let filled = 0;
    const clashes: string[] = [];
    for (const account of pending.rows) {
      const hash = mailboxLookup(decryptField(account.email_enc));
      // The oldest account of a mailbox gets the hash; a later one for the same mailbox is reported.
      const updated = await db.execute(sql`
        UPDATE app.donor_accounts SET mailbox_hash = ${hash}
        WHERE id = ${account.id}::uuid
          AND NOT EXISTS (SELECT 1 FROM app.donor_accounts other WHERE other.mailbox_hash = ${hash})`);
      if (updated.rowCount === 1) filled += 1;
      else clashes.push(account.id);
    }
    console.log(`Filled the mailbox hash of ${filled} donor account(s).`);
    if (clashes.length > 0) {
      exitCode = 1;
      console.error(
        `${clashes.length} account(s) share a mailbox with an older account and were left as they are:\n  ` +
          clashes.join("\n  ") +
          "\nDecide which account of each pair stays, then run this again.",
      );
    } else {
      console.log("Now run `npm run db:migrate` again.");
    }
  }
} catch (err) {
  exitCode = 1;
  console.error("Filling the mailbox hashes failed:", (err as Error).message);
} finally {
  await pool.end();
}
process.exit(exitCode);
