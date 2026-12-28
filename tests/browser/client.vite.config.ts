import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  base: "/e2e/",
  worker: { format: "es", rolldownOptions: { output: { entryFileNames: "[name].js" } } },
  build: {
    outDir: "/client",
    emptyOutDir: true,
    lib: { entry: "e2e-client.ts", formats: ["es"], fileName: "client" },
  },
});
