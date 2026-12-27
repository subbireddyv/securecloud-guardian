import * as opaque from "@serenity-kit/opaque";
import Fastify, { type FastifyInstance } from "fastify";

export async function createApp(serverSetup: string): Promise<FastifyInstance> {
  await opaque.ready;
  // Deriving the public key fails if the setup is missing or damaged.
  opaque.server.getPublicKey(serverSetup);

  const app = Fastify();
  app.get("/health", () => ({ status: "ok" }));
  return app;
}
