import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  cacheDir: "/tmp/vite",
  optimizeDeps: { include: ["@digitaldefiance/reed-solomon-erasure.wasm/browser", "@hpke/core", "shamir-secret-sharing"] },
  test: {
    include: ["tests/crypto/*.test.ts", "tests/demo/*.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
