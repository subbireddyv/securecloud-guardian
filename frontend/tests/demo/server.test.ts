import { beforeAll, expect, test } from "vitest";

import { accounts, server, startDemo } from "../../demo/demo";
import type { Session } from "../../src/api";
import { NODES } from "../../src/nodes";

let maya: Session;

function openMaya(): Session {
  const session = accounts.open("maya");
  if (!session) throw new Error("The sample account did not open");
  return session;
}

beforeAll(async () => {
  await startDemo();
  server.waits = false;
  maya = openMaya();
});

const names = async (session: Session) =>
  (await session.listFiles()).map(({ opened }) => opened?.details.name).sort();

async function firstFile(session: Session) {
  const [file] = await session.listFiles();
  if (!file) throw new Error("There is no file");
  return file;
}

/** Changes one byte of the piece on a node, as a broken disk would. */
function damage(fileId: string, node: string): void {
  const piece = server.nodes.get(node)?.read(fileId, 0);
  if (!piece) throw new Error("There is no piece");
  piece[0] = (piece[0] ?? 0) ^ 1;
}

test("the sample files are really encrypted and shared", async () => {
  expect(await names(maya)).toEqual(["lemon-pasta.txt", "weekend-plan.txt"]);
  const stored = JSON.stringify([...server.database.files.values()]);
  expect(stored).not.toContain("lemon");
  expect(stored).not.toContain("weekend");
});

test("the server refuses the file requests of an admin, and admin requests of a user", async () => {
  await expect(maya.admin.listUsers()).rejects.toMatchObject({ status: 403, code: "not_allowed" });
  const admin = accounts.open("admin");
  await expect(admin?.listFiles()).rejects.toMatchObject({ status: 403, code: "not_allowed" });
  maya = openMaya();
});

test("a person without access cannot get the pieces of a file", async () => {
  await maya.upload(new Blob(["only for maya"]), "private.txt");
  const file = await firstFile(maya);
  const tom = accounts.open("tom");
  await expect(tom?.download(file)).rejects.toMatchObject({ status: 404 });
  maya = openMaya();
  await maya.deleteFile(file.id);
});

test("changed pieces on two nodes are ignored, and a third one stops the download", async () => {
  const id = await maya.upload(new Blob(["some text"]), "damaged.txt");
  const file = await firstFile(maya);
  expect(file.id).toBe(id);
  damage(id, "node1");
  damage(id, "node3");
  expect(await (await maya.download(file)).content.text()).toBe("some text");
  damage(id, "node5");
  await expect(maya.download(file)).rejects.toMatchObject({ code: "not_enough_nodes" });
});

test("uploads need four nodes", async () => {
  const [first = "", second = ""] = NODES;
  server.switchNode(first, false);
  await maya.upload(new Blob(["four nodes"]), "four.txt");
  expect((await firstFile(maya)).missingPieces).toEqual([[first]]);
  server.switchNode(second, false);
  const before = await names(maya);
  await expect(maya.upload(new Blob(["three nodes"]), "three.txt")).rejects.toMatchObject({
    code: "not_enough_nodes",
  });
  expect(await names(maya)).toEqual(before);
  server.switchNode(first, true);
  server.switchNode(second, true);
});
