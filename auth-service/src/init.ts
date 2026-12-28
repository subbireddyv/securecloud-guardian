import { createSecrets } from "./secrets.ts";

try {
  const result = await createSecrets("/out");
  const messages = {
    created: "Secrets created.",
    added: "Secrets for a new service added.",
    kept: "Secrets already exist.",
  };
  console.log(messages[result]);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not create secrets.");
  process.exitCode = 1;
}
