import assert from "node:assert/strict";
import { before, test } from "node:test";

import * as opaque from "@serenity-kit/opaque";
import type { FastifyInstance } from "fastify";

import { createApp } from "../src/app.ts";

let app: FastifyInstance;
let record: string;

// The smallest cost is enough here. The app uses the settings in docs/design.md.
const keyStretching = { "argon2id-custom": { iterations: 1, memory: 8, parallelism: 1 } } as const;

async function post(url: string, payload: object) {
  const response = await app.inject({ method: "POST", url, payload });
  return { status: response.statusCode, body: response.json<Record<string, string>>() };
}

async function register(username: string, password: string): Promise<string> {
  const client = opaque.client.startRegistration({ password });
  const { body } = await post("/registration", {
    username,
    registrationRequest: client.registrationRequest,
  });
  return opaque.client.finishRegistration({
    clientRegistrationState: client.clientRegistrationState,
    registrationResponse: body["registrationResponse"] ?? "",
    password,
    keyStretching,
  }).registrationRecord;
}

before(async () => {
  await opaque.ready;
  app = await createApp(opaque.server.createSetup());
  record = await register("alice", "right password");
});

test("the right password is accepted", async () => {
  const password = "right password";
  const client = opaque.client.startLogin({ password });
  const start = await post("/login/start", {
    username: "alice",
    startLoginRequest: client.startLoginRequest,
    registrationRecord: record,
  });
  const result = opaque.client.finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: start.body["loginResponse"] ?? "",
    password,
    keyStretching,
  });
  assert.ok(result);
  const finish = {
    serverLoginState: start.body["serverLoginState"],
    finishLoginRequest: result.finishLoginRequest,
  };
  assert.equal((await post("/login/finish", finish)).status, 200);

  const other = await post("/login/start", {
    username: "alice",
    startLoginRequest: client.startLoginRequest,
    registrationRecord: record,
  });
  const mixed = { ...finish, serverLoginState: other.body["serverLoginState"] };
  assert.equal((await post("/login/finish", mixed)).status, 400);
});

test("a wrong password gives no key", async () => {
  const client = opaque.client.startLogin({ password: "wrong password" });
  const { body } = await post("/login/start", {
    username: "alice",
    startLoginRequest: client.startLoginRequest,
    registrationRecord: record,
  });
  const result = opaque.client.finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: body["loginResponse"] ?? "",
    password: "wrong password",
    keyStretching,
  });
  assert.equal(result, undefined);
});

test("real and unknown names get the same kind of stable reply", async () => {
  const { startLoginRequest } = opaque.client.startLogin({ password: "guess" });
  const reply = async (username: string, registrationRecord: string | null) => {
    const { status, body } = await post("/login/start", {
      username,
      startLoginRequest,
      registrationRecord,
    });
    assert.equal(status, 200);
    return Buffer.from(body["loginResponse"] ?? "", "base64url");
  };
  const stable = new Set<string>();
  for (const [name, saved] of [["alice", record], ["nobody", null], ["no-one", null]] as const) {
    const [first, second] = [await reply(name, saved), await reply(name, saved)];
    assert.equal(first.length, 320);
    assert.deepEqual(first.subarray(0, 32), second.subarray(0, 32));
    assert.notDeepEqual(first.subarray(32, 64), second.subarray(32, 64));
    stable.add(first.toString("hex", 0, 32));
  }
  assert.equal(stable.size, 3);
  // The same name answers the same way before and after somebody signs up with it.
  assert.deepEqual(
    (await reply("alice", null)).subarray(0, 32),
    (await reply("alice", record)).subarray(0, 32),
  );
});

test("bad requests are refused without repeating them", async () => {
  for (const [url, payload] of [
    ["/registration", { username: "alice", registrationRequest: "secret-value" }],
    ["/registration", { username: "alice" }],
    ["/login/finish", { serverLoginState: "secret-value", finishLoginRequest: "x" }],
  ] as const) {
    const { status, body } = await post(url, payload);
    assert.equal(status, 400);
    assert.deepEqual(body, { error: "refused" });
  }
});
