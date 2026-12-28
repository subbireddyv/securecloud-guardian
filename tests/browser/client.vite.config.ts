import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  base: "/e2e/",
  worker: { format: "es", rolldownOptions: { output: { entryFileNames: "[name].js" } } },
  build: {
    outDir: "/client",
    emptyOutDir: true,
    lib: { entry: { client: "e2e-client.ts", speed: "e2e-speed.ts" }, formats: ["es"] },
  },
});
