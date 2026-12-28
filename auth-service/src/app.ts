import * as opaque from "@serenity-kit/opaque";
import Fastify, { type FastifyInstance } from "fastify";

const text = { type: "string", minLength: 1, maxLength: 2048 };

function body(properties: Record<string, object>) {
  const required = Object.keys(properties);
  return { schema: { body: { type: "object", additionalProperties: false, required, properties } } };
}

interface RegistrationBody {
  username: string;
  registrationRequest: string;
}

interface LoginStartBody {
  username: string;
  startLoginRequest: string;
  registrationRecord: string | null;
}

interface LoginFinishBody {
  serverLoginState: string;
  finishLoginRequest: string;
}

/** The server side of OPAQUE. It keeps no state: the backend holds the login state. */
export async function createApp(serverSetup: string): Promise<FastifyInstance> {
  await opaque.ready;
  // Deriving the public key fails if the setup is missing or damaged.
  opaque.server.getPublicKey(serverSetup);

  const app = Fastify({ bodyLimit: 16 * 1024 });

  // The original error could repeat part of the request, so it is not returned.
  app.setErrorHandler((_error, _request, reply) => reply.code(400).send({ error: "refused" }));

  app.get("/health", () => ({ status: "ok" }));

  app.post<{ Body: RegistrationBody }>(
    "/registration",
    body({ username: text, registrationRequest: text }),
    ({ body: { username, registrationRequest } }) =>
      opaque.server.createRegistrationResponse({
        serverSetup,
        userIdentifier: username,
        registrationRequest,
      }),
  );

  // Without a record, OPAQUE makes a reply that looks like one for a real user.
  app.post<{ Body: LoginStartBody }>(
    "/login/start",
    body({
      username: text,
      startLoginRequest: text,
      registrationRecord: { ...text, type: ["string", "null"] },
    }),
    ({ body: { username, startLoginRequest, registrationRecord } }) =>
      opaque.server.startLogin({
        serverSetup,
        userIdentifier: username,
        startLoginRequest,
        registrationRecord,
      }),
  );

  // Throws, and so replies with 400, if the password was wrong.
  app.post<{ Body: LoginFinishBody }>(
    "/login/finish",
    body({ serverLoginState: text, finishLoginRequest: text }),
    ({ body: { serverLoginState, finishLoginRequest } }) => {
      opaque.server.finishLogin({ serverLoginState, finishLoginRequest });
      return { status: "ok" };
    },
  );

  return app;
}
