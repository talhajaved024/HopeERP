import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll } from "vitest";

/**
 * Every test file gets its own copy of the migrated database, so no file sees what another one
 * wrote and the order the files run in doesn't matter (it differs between a developer's computer
 * and GitHub). Runs before the file's own imports, which read DATABASE_URL.
 */
const templateUrl = (process.env.TEST_TEMPLATE_DATABASE_URL ??= process.env.TEST_ADMIN_DATABASE_URL);
if (!templateUrl) throw new Error("test/global-setup.ts did not run");
const template = new URL(templateUrl).pathname.slice(1);
const database = `test_${randomUUID().replaceAll("-", "")}`;
const maintenanceUrl = withDatabase(templateUrl, "postgres");

function withDatabase(url: string, name: string): string {
  const copy = new URL(url);
  copy.pathname = `/${name}`;
  return copy.toString();
}

async function maintain(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: maintenanceUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

await maintain(`CREATE DATABASE ${database} TEMPLATE ${template}`);
process.env.TEST_ADMIN_DATABASE_URL = withDatabase(templateUrl, database);
process.env.DATABASE_URL = withDatabase(process.env.DATABASE_URL ?? "", database);

afterAll(async () => {
  const { pool } = await import("../src/db/client");
  if (!pool.ended) await pool.end();
  await maintain(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
});
