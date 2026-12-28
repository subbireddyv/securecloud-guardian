import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    outDir: "/client",
    emptyOutDir: true,
    lib: { entry: "e2e-client.ts", formats: ["es"], fileName: "client" },
  },
});
