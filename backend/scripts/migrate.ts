import { migrate } from "./lib/migrator";

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error("MIGRATION_DATABASE_URL is not set (see .env.example).");
  process.exit(1);
}

try {
  const { applied, skipped } = await migrate(url, { log: (m) => console.log(m) });
  console.log(
    applied.length === 0
      ? `Database is up to date (${skipped.length} file(s) already applied).`
      : `Done: ${applied.length} applied, ${skipped.length} already applied.`,
  );
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
