import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    // https origin so `__Host-` / Secure cookies behave as they do in production.
    environmentOptions: { jsdom: { url: "https://portal.test/" } },
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    restoreMocks: true,
    // Form tests take 1-2 s alone and over 5 s (the default limit) when the whole suite shares the processor.
    testTimeout: 20_000,
    server: { deps: { inline: ["@hope/shared"] } },
  },
});
