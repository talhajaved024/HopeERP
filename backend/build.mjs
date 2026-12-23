/**
 * Production build (`npm run build -w backend`): bundles the three entry points to plain
 * JavaScript in `dist/` so the containers run `node dist/server.js` with no TypeScript runner.
 *
 *   dist/server.js   the API
 *   dist/worker.js   the background worker (PDFs, email, images, imports)
 *   dist/migrate.js  the migration runner (a separate, reviewed deploy step)
 *
 * Third-party packages stay external and are loaded from node_modules at run time (several are
 * native: argon2, sharp, playwright). The one exception is the workspace package @hope/shared,
 * which is TypeScript source and is therefore bundled in.
 */
import { cp, rm } from "node:fs/promises";
import { build } from "esbuild";

const externalPackages = {
  name: "external-packages",
  setup(pluginBuild) {
    // A bare specifier ("express", "node:fs", "@aws-sdk/client-s3") that is not our own workspace.
    pluginBuild.onResolve({ filter: /^[^./]/ }, (args) =>
      args.path.startsWith("@hope/") || /^[A-Za-z]:[\\/]/.test(args.path) ? null : { path: args.path, external: true },
    );
  },
};

await rm("dist", { recursive: true, force: true });
await build({
  entryPoints: {
    server: "src/server.ts",
    worker: "src/worker.ts",
    migrate: "scripts/migrate.ts",
    // One-time bootstrap of a fresh installation (hope-erp/docs/deployment-hostinger.md).
    "create-super-admin": "scripts/create-super-admin.ts",
    "prepare-storage": "scripts/prepare-storage.ts",
    "check-scanner": "scripts/check-scanner.ts",
    "check-video": "scripts/check-video.ts",
  },
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  splitting: true,
  sourcemap: true,
  plugins: [externalPackages],
  logLevel: "info",
});
// Document templates are read from disk at run time (src/lib/template.ts).
await cp("src/templates", "dist/templates", { recursive: true });
