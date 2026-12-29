import { fileURLToPath } from "node:url";

import { playwright } from "@vitest/browser-playwright";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const masterKey = fileURLToPath(new URL("demo/replace/masterKey.ts", import.meta.url));

/** The server of the demo gets the master key from here, as in vite.demo.config.ts. */
const demoMasterKey: Plugin = {
  name: "demo-master-key",
  enforce: "pre",
  resolveId: (source, importer) =>
    source === "../crypto/masterKey" && importer?.endsWith("/src/api/account.ts") ? masterKey : null,
};

export default defineConfig({
  plugins: [demoMasterKey],
  cacheDir: "/tmp/vite",
  optimizeDeps: { include: ["@digitaldefiance/reed-solomon-erasure.wasm/browser", "@hpke/core", "@serenity-kit/opaque", "shamir-secret-sharing"] },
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
