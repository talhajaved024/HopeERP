import pg from "pg";

/** Development-only passwords of the login roles (the same as db/setup-local.sql and .env.example). */
export const DEV_ROLE_PASSWORDS = { hope_app: "hope_app_dev", hope_migrator: "hope_migrator_dev" } as const;

/**
 * Throwaway test databases only (Testcontainers in backend/test, the e2e/load-test API): sets the
 * development passwords after the bootstrap, which creates the login roles WITHOUT a password
 * (security audit L1). Never used against a real database; production sets real passwords
 * (docs/deployment-vps.md §7).
 */
export async function setDevelopmentRolePasswords(superuserUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: superuserUrl });
  await client.connect();
  try {
    // ALTER ROLE takes no bind parameters; the values are the fixed constants above.
    for (const [role, password] of Object.entries(DEV_ROLE_PASSWORDS)) {
      await client.query(`ALTER ROLE ${client.escapeIdentifier(role)} PASSWORD ${client.escapeLiteral(password)}`);
    }
  } finally {
    await client.end();
  }
}
