import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { migrate } from "../scripts/lib/migrator";
import { setDevelopmentRolePasswords } from "../scripts/lib/dev-roles";

const IMAGE = process.env.PG_TEST_IMAGE ?? "postgres:18";
const DATABASE = "hope_test";

interface TestDatabase {
  host: string;
  port: number;
  stop: () => Promise<void>;
}

/** Preferred: Testcontainers (docs/02-backend.md §12). */
async function startWithTestcontainers(): Promise<TestDatabase> {
  const container = await new PostgreSqlContainer(IMAGE)
    .withDatabase(DATABASE)
    .withUsername("postgres")
    .withPassword("postgres")
    .start();
  return {
    host: container.getHost(),
    port: container.getPort(),
    stop: async () => void (await container.stop()),
  };
}

function docker(args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * Fallback for Docker Desktop on Windows when only the `desktop-linux` context pipe exists:
 * Testcontainers cannot reach it (Node's URL parser normalises `npipe:////./pipe/...`), but the
 * docker CLI can. Same image, same throwaway lifecycle.
 */
async function startWithDockerCli(): Promise<TestDatabase> {
  const id = docker([
    "run", "-d", "--rm",
    "-e", "POSTGRES_PASSWORD=postgres",
    "-e", `POSTGRES_DB=${DATABASE}`,
    "-p", "127.0.0.1::5432",
    IMAGE,
  ]);
  const stop = async () => void docker(["rm", "-f", id]);
  try {
    const port = Number(docker(["port", id, "5432/tcp"]).split("\n")[0]?.split(":").pop());
    if (!Number.isInteger(port)) throw new Error("Could not determine the mapped PostgreSQL port");

    const deadline = Date.now() + 90_000;
    for (;;) {
      const probe = new pg.Client({
        host: "127.0.0.1", port, user: "postgres", password: "postgres", database: DATABASE,
      });
      try {
        await probe.connect();
        await probe.query("SELECT 1");
        await probe.end();
        return { host: "127.0.0.1", port, stop };
      } catch (err) {
        await probe.end().catch(() => undefined);
        if (Date.now() > deadline) throw err;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  } catch (err) {
    await stop().catch(() => undefined);
    throw err;
  }
}

/**
 * Starts a throwaway PostgreSQL, applies db/bootstrap + db/migrations with the real migration
 * runner, and exports the configuration the API reads. The API connects as the least-privileged
 * `hope_app` role, exactly as in production, so privilege mistakes fail tests.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  let database: TestDatabase;
  try {
    database = await startWithTestcontainers();
  } catch (err) {
    if (!/container runtime strategy/i.test((err as Error).message)) throw err;
    database = await startWithDockerCli();
  }

  try {
    const hostPort = `${database.host}:${database.port}`;
    const adminUrl = `postgres://postgres:postgres@${hostPort}/${DATABASE}`;
    await migrate(adminUrl);
    // The bootstrap creates the login roles without passwords; this throwaway database gets the dev ones.
    await setDevelopmentRolePasswords(adminUrl);

    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    Object.assign(process.env, {
      NODE_ENV: "test",
      TEST_ADMIN_DATABASE_URL: adminUrl,
      DATABASE_URL: `postgres://hope_app:hope_app_dev@${hostPort}/${DATABASE}`,
      CORS_ORIGINS: "http://localhost:3200",
      PORTAL_URL: "http://localhost:3200",
      COOKIE_SECRET: randomBytes(32).toString("hex"),
      PASSWORD_PEPPER: randomBytes(32).toString("hex"),
      FIELD_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: publicKey.export({ type: "spki", format: "pem" }).toString(),
      // No outbound calls from tests.
      HIBP_CHECK: "false",
      // A test "office" network (TEST-NET-1); test clients otherwise use 10.x addresses.
      SECURITY_ALLOWLIST: "192.0.2.0/24",
    });
    delete process.env.VALKEY_URL;
    delete process.env.JWT_PRIVATE_KEY_FILE;
    delete process.env.JWT_PUBLIC_KEY_FILE;
    // Tests capture mail with setMailer; never let a real sender in from the shell.
    delete process.env.CLAMAV_URL;
    delete process.env.GMAIL_USER;
    delete process.env.GMAIL_APP_PASSWORD;
    // Nor a real WhatsApp sender: tests use setWhatsappSender.
    delete process.env.WHATSAPP_API_KEY;
    delete process.env.whatsapp_api_key;
  } catch (err) {
    await database.stop();
    throw err;
  }

  return database.stop;
}
