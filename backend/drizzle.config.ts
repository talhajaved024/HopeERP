import { defineConfig } from "drizzle-kit";

// Used only by `npm run db:introspect` (drizzle-kit pull). SQL migrations in
// hope-erp/db/migrations are the source of truth; Drizzle never generates migrations here.
export default defineConfig({
  dialect: "postgresql",
  out: "./drizzle",
  schemaFilter: ["app"],
  dbCredentials: {
    url: process.env.MIGRATION_DATABASE_URL ?? "",
  },
});
