import { afterAll } from "vitest";

afterAll(async () => {
  const { pool } = await import("../src/db/client");
  if (!pool.ended) await pool.end();
});
