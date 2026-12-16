import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Resolves a file named in configuration (a key file, the logo). An absolute path is used as is.
 * A relative one is "relative to the repository root" — which sits at a different distance from
 * this code in development (src/config), in the production bundle (dist) and in a container —
 * so each ancestor of the code and of the working directory is tried, nearest first.
 */
export function resolveConfigFile(file: string): string {
  if (path.isAbsolute(file)) return file;
  const starts = [import.meta.dirname, process.cwd()];
  for (const start of starts) {
    let dir = start;
    for (let depth = 0; depth < 5; depth++) {
      const candidate = path.resolve(dir, file);
      if (existsSync(candidate)) return candidate;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return path.resolve(process.cwd(), file);
}
