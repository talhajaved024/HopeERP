import path from "node:path";
import type { NextConfig } from "next";

/** Set by front-end/Dockerfile: a self-contained server for the container image. */
const standalone = process.env.NEXT_OUTPUT === "standalone";

const version = process.env.APP_VERSION?.trim() || "dev";

const nextConfig: NextConfig = {
  ...(version !== "dev" ? { deploymentId: version } : {}),
  env: { NEXT_PUBLIC_APP_VERSION: version },
  reactStrictMode: true,
  reactCompiler: true,
  poweredByHeader: false,
  transpilePackages: ["@hope/shared"],
  // Do not let `next dev` write an AGENTS.md into the workspace.
  agentRules: false,
  // A separate build folder for a second server next to `next dev` (end-to-end and load tests).
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  ...(standalone
    ? {
        output: "standalone" as const,
        // The portal is a workspace of a monorepo: trace files from the repository root.
        outputFileTracingRoot: path.join(import.meta.dirname, ".."),
      }
    : {}),
};

export default nextConfig;
