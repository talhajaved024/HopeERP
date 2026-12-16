import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { getEnv } from "../config/env";
import { logger } from "../lib/logger";

/** Pool max 10 per instance (docs/02-backend.md §11); PgBouncer sits in front in production. */
export const pool = new pg.Pool({
  connectionString: getEnv().databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on("error", (err) => logger.error({ err }, "idle database client error"));

export const db = drizzle(pool);

export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Anything a repository can run queries on: the pool or an open transaction. */
export type Executor = Db | Tx;
