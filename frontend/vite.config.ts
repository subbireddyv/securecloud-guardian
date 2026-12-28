import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  build: {
    // The Content-Security-Policy does not allow data: URLs.
    assetsInlineLimit: 0,
  },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "page rules", include: ["tests/*.test.ts"], environment: "node" },
      },
      {
        extends: true,
        test: { name: "crypto", include: ["tests/crypto/*.test.ts"], environment: "node" },
      },
    ],
  },
});
