import { defineConfig } from "@playwright/test";

export default defineConfig({
  testMatch: "*.spec.ts",
  outputDir: "/tmp/test-results",
  forbidOnly: true,
  use: { baseURL: "http://localhost:8080", browserName: "chromium" },
});
