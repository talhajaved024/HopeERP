import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * `hope-erp/db` in the specification pack is the source of truth for the schema. In a container
 * the SQL files are copied next to the bundle, and HOPE_DB_DIR says where.
 */
export const DB_DIR = process.env.HOPE_DB_DIR
  ? path.resolve(process.env.HOPE_DB_DIR)
  : path.resolve(here, "../../../hope-erp/db");

const BOOTSTRAP_NAME = "bootstrap/roles.sql";
const NO_TX_MARKER = "-- migrate:no-transaction";

export interface MigrateResult {
  applied: string[];
  skipped: string[];
}

export interface MigrateOptions {
  dbDir?: string;
  log?: (message: string) => void;
}

/**
 * Applies `bootstrap/roles.sql` once, then `migrations/*.sql` in filename order, recording each
 * file in `public.schema_migrations`. Re-running is a no-op.
 */
export async function migrate(
  connectionString: string,
  options: MigrateOptions = {},
): Promise<MigrateResult> {
  const dbDir = options.dbDir ?? DB_DIR;
  const log = options.log ?? (() => undefined);
  const client = new pg.Client({ connectionString });
  await client.connect();
  const result: MigrateResult = { applied: [], skipped: [] };

  try {
    // One migrator at a time.
    await client.query("SELECT pg_advisory_lock(hashtext('hope-erp:migrate'))");
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        filename   text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);

    const done = new Set(
      (
        await client.query<{ filename: string }>("SELECT filename FROM public.schema_migrations")
      ).rows.map((r) => r.filename),
    );

    if (done.has(BOOTSTRAP_NAME)) {
      result.skipped.push(BOOTSTRAP_NAME);
    } else {
      await applyBootstrap(client, dbDir);
      result.applied.push(BOOTSTRAP_NAME);
      log(`applied ${BOOTSTRAP_NAME}`);
    }

    const migrationsDir = path.join(dbDir, "migrations");
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();

    for (const file of files) {
      if (done.has(file)) {
        result.skipped.push(file);
        continue;
      }
      const sqlText = await readFile(path.join(migrationsDir, file), "utf8");
      const useTx = !sqlText.includes(NO_TX_MARKER);
      try {
        if (useTx) await client.query("BEGIN");
        await client.query(sqlText);
        await client.query("INSERT INTO public.schema_migrations (filename) VALUES ($1)", [file]);
        if (useTx) await client.query("COMMIT");
      } catch (err) {
        if (useTx) await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
      } finally {
        // Migrations set search_path for themselves; do not leak it into the next file.
        await client.query("RESET search_path");
      }
      result.applied.push(file);
      log(`applied ${file}`);
    }
    return result;
  } finally {
    await client.end();
  }
}

/**
 * The role bootstrap needs CREATEROLE. In CI/containers the migrator connection is a superuser
 * and applies it here. Locally the migrator is the unprivileged `hope_migrator`, and a superuser
 * runs `db/setup-local.sql` once instead (which records the bootstrap as applied).
 */
async function applyBootstrap(client: pg.Client, dbDir: string): Promise<void> {
  const { rows } = await client.query<{ can_create_roles: boolean }>(
    "SELECT (rolsuper OR rolcreaterole) AS can_create_roles FROM pg_roles WHERE rolname = current_user",
  );
  if (!rows[0]?.can_create_roles) {
    throw new Error(
      "The role bootstrap has not been applied and the migration user cannot create roles. " +
        "Run db/setup-local.sql once as a PostgreSQL superuser, then re-run the migration.",
    );
  }
  const sqlText = await readFile(path.join(dbDir, "bootstrap", "roles.sql"), "utf8");
  await client.query("BEGIN");
  try {
    await client.query(sqlText);
    await client.query("INSERT INTO public.schema_migrations (filename) VALUES ($1)", [
      BOOTSTRAP_NAME,
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw new Error(`${BOOTSTRAP_NAME} failed: ${(err as Error).message}`, { cause: err });
  }
}
