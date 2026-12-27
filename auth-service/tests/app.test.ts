import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import * as opaque from "@serenity-kit/opaque";

import { createApp } from "../src/app.ts";

test("is healthy with a valid setup", async () => {
  await opaque.ready;
  const app = await createApp(opaque.server.createSetup());
  const response = await app.inject("/health");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: "ok" });
});

test("rejects a damaged setup", async () => {
  await assert.rejects(createApp("not-a-setup"));
});

test("exits with an error when the setup file is missing", () => {
  const result = spawnSync("node", ["src/server.ts"], {
    env: { ...process.env, OPAQUE_SETUP_FILE: "/does/not/exist" },
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /OPAQUE setup is missing/);
});
