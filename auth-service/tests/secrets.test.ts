import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";

import { createSecrets, NODE_NAMES } from "../src/secrets.ts";

let root: string;

const read = (path: string) => readFile(join(root, path), "utf8");

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "secrets-"));
  for (const volume of ["db", "migrate", "backend", "auth", "activity", ...NODE_NAMES]) {
    await mkdir(join(root, volume));
  }
});

test("each service gets only the secrets it needs", async () => {
  assert.equal(await createSecrets(root), "created");
  assert.deepEqual((await readdir(join(root, "db"))).sort(), [
    "activity_password",
    "admin_password",
    "app_password",
    "owner_password",
  ]);
  assert.deepEqual(await readdir(join(root, "migrate")), ["owner_password"]);
  assert.deepEqual(await readdir(join(root, "auth")), ["opaque_setup"]);
  assert.deepEqual(await readdir(join(root, "activity")), ["activity_password"]);
  assert.deepEqual((await readdir(join(root, "backend"))).sort(), [
    "app_password",
    "deleted_name_key",
    ...NODE_NAMES.map((name) => `${name}_token`),
  ]);
  for (const name of NODE_NAMES) {
    assert.deepEqual(await readdir(join(root, name)), ["node_token"]);
  }
});

test("shared secrets match and node tokens are all different", async () => {
  await createSecrets(root);
  assert.equal(await read("db/owner_password"), await read("migrate/owner_password"));
  assert.equal(await read("db/app_password"), await read("backend/app_password"));
  assert.equal(await read("db/activity_password"), await read("activity/activity_password"));
  const tokens = await Promise.all(NODE_NAMES.map((name) => read(`${name}/node_token`)));
  assert.equal(new Set(tokens).size, NODE_NAMES.length);
  assert.equal(tokens[0], await read("backend/node1_token"));
});

test("files can be read only by their owner", async () => {
  await createSecrets(root);
  assert.equal((await stat(join(root, "auth/opaque_setup"))).mode & 0o777, 0o400);
});

test("a second run keeps the same secrets", async () => {
  await createSecrets(root);
  const before = await read("auth/opaque_setup");
  assert.equal(await createSecrets(root), "kept");
  assert.equal(await read("auth/opaque_setup"), before);
});

test("stops without changes when only some secrets are missing", async () => {
  await createSecrets(root);
  const before = await read("db/app_password");
  await rm(join(root, "auth/opaque_setup"));
  await assert.rejects(createSecrets(root), /missing: auth\/opaque_setup/);
  assert.equal(await read("db/app_password"), before);
  assert.deepEqual(await readdir(join(root, "auth")), []);
});

test("an installation without the activity service gets only its secrets", async () => {
  await createSecrets(root);
  await rm(join(root, "db/activity_password"));
  await rm(join(root, "activity/activity_password"));
  const before = await read("db/app_password");
  assert.equal(await createSecrets(root), "added");
  assert.equal(await read("db/app_password"), before);
  assert.equal(await read("db/activity_password"), await read("activity/activity_password"));
});

test("an installation from before accounts could be deleted gets only the new key", async () => {
  await createSecrets(root);
  await rm(join(root, "backend/deleted_name_key"));
  const before = await read("backend/app_password");
  assert.equal(await createSecrets(root), "added");
  assert.equal(await read("backend/app_password"), before);
  const key = await read("backend/deleted_name_key");
  assert.equal(await createSecrets(root), "kept");
  assert.equal(await read("backend/deleted_name_key"), key);
});

test("stops if only one of the two activity secrets is missing", async () => {
  await createSecrets(root);
  await rm(join(root, "db/activity_password"));
  await assert.rejects(createSecrets(root), /missing: db\/activity_password/);
});

test("an old installation with a missing secret is not repaired by accident", async () => {
  await createSecrets(root);
  for (const path of ["db/activity_password", "activity/activity_password", "auth/opaque_setup"]) {
    await rm(join(root, path));
  }
  await assert.rejects(createSecrets(root), /missing: auth\/opaque_setup/);
  assert.deepEqual(await readdir(join(root, "activity")), []);
});
