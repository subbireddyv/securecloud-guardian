import { readFile } from "node:fs/promises";

import { createApp } from "./app.ts";

const setupFile = process.env["OPAQUE_SETUP_FILE"] ?? "/secrets/opaque_setup";

try {
  const serverSetup = (await readFile(setupFile, "ascii")).trim();
  const app = await createApp(serverSetup);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void app.close());
  }
  await app.listen({ host: "0.0.0.0", port: 8000 });
} catch {
  // The original error could contain part of the setup, so it is not printed.
  console.error("Could not start: the OPAQUE setup is missing or not valid.");
  process.exitCode = 1;
}
