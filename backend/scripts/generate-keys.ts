/**
 * Generates the Ed25519 key pair used to sign access tokens (development only —
 * production keys come from the secrets manager). Existing keys are never overwritten.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../secrets");
const privatePath = path.join(dir, "jwt-ed25519.pem");
const publicPath = path.join(dir, "jwt-ed25519.pub.pem");

if (existsSync(privatePath) || existsSync(publicPath)) {
  console.log(`Keys already exist in ${dir}; nothing to do.`);
} else {
  mkdirSync(dir, { recursive: true });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(publicPath, publicKey.export({ type: "spki", format: "pem" }));
  console.log(`Wrote ${privatePath}\nWrote ${publicPath}`);
}
