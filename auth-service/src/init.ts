import { createSecrets } from "./secrets.ts";

try {
  const result = await createSecrets("/out");
  console.log(result === "created" ? "Secrets created." : "Secrets already exist.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not create secrets.");
  process.exitCode = 1;
}
