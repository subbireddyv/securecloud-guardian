import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  build: {
    // The Content-Security-Policy does not allow data: URLs.
    assetsInlineLimit: 0,
  },
  test: { environment: "jsdom" },
});
