import { defineConfig } from "@playwright/test";

export default defineConfig({
  testMatch: "*.spec.ts",
  outputDir: "/tmp/test-results",
  forbidOnly: true,
  workers: 1,
  // The files build on each other: accounts first, then broken nodes.
  maxFailures: 1,
  timeout: 20_000,
  use: { baseURL: process.env["BASE_URL"] ?? "http://localhost:8090", browserName: "chromium" },
});
