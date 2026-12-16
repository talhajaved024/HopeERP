/**
 * MapLibre GL runs tile work in a Web Worker shipped as a separate file. It locates that file
 * relative to its own module URL, which a bundler rewrites — so the portal serves the worker
 * from its own origin (`/vendor/maplibre-gl-worker.mjs`, allowed by CSP `worker-src 'self'`)
 * and points MapLibre at it with `setWorkerUrl()`. Runs before `dev` and `build`.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(path.dirname(require.resolve("maplibre-gl/package.json")), "dist", "maplibre-gl-worker.mjs");
const targetDir = path.resolve(here, "../public/vendor");

mkdirSync(targetDir, { recursive: true });
copyFileSync(source, path.join(targetDir, "maplibre-gl-worker.mjs"));
