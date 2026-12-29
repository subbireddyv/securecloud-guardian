import { beforeAll, expect, test } from "vitest";

import { DEMO_ADMIN, server, startDemo } from "../../demo/demo";
import {
  changeContact,
  changePassword,
  createRecoveryCode,
  deleteAccount,
  inviteAdmin,
  logIn,
  recover,
  signUp,
  type NewAccount,
  type NewRecoveryCode,
  type Session,
} from "../../src/api";
import { NODES } from "../../src/nodes";

const PASSWORD = "Seven-Blue-kites-7";
const NEW_PASSWORD = "Eight-Green-boats-8";

const account = (username: string, phone: string): NewAccount => ({
  username,
  firstName: "Zelda",
  lastName: "Quillfeather",
  email: `${username}@example.com`,
  phone,
  password: PASSWORD,
});

async function finish(recovery: NewRecoveryCode): Promise<string> {
  await recovery.finish();
  return recovery.code;
}

let maya: Session;
let mayasCode: string;

const openMaya = async () => (maya = await logIn("maya", PASSWORD));
const openAdmin = () => logIn(DEMO_ADMIN.username, DEMO_ADMIN.password);

beforeAll(async () => {
  await startDemo();
  mayasCode = await finish(await signUp(account("maya", "+12025550123")));
  await finish(await signUp(account("tom", "+12025550124")));
  await openMaya();
}, 60_000);

const names = async (session: Session) =>
  (await session.listFiles()).map(({ opened }) => opened?.details.name).sort();

async function firstFile(session: Session) {
  const [file] = await session.listFiles();
  if (!file) throw new Error("There is no file");
  return file;
}

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("IndexedDB failed"));
    };
  });

async function openStores(mode: IDBTransactionMode) {
  const database = await done(indexedDB.open("securecloud-guardian-demo"));
  const transaction = database.transaction(["state", "pieces"], mode);
  return { state: transaction.objectStore("state"), pieces: transaction.objectStore("pieces") };
}

/** Changes one byte of the piece on a node, as a broken disk would. */
async function damage(fileId: string, node: string): Promise<void> {
  const { pieces } = await openStores("readwrite");
  const piece = (await done(pieces.get([fileId, node, 0]))) as Uint8Array | undefined;
  if (!piece) throw new Error("There is no piece");
  piece[0] = (piece[0] ?? 0) ^ 1;
  await done(pieces.put(piece, [fileId, node, 0]));
}

/** Everything that the demo has stored, as text. Bytes become one character each. */
async function storedText(): Promise<string> {
  const { state, pieces } = await openStores("readonly");
  const all = await Promise.all([done(state.getAll()), done(pieces.getAll())]);
  return JSON.stringify(all, (_, value: unknown) => {
    if (value instanceof Map || value instanceof Set) return [...value] as unknown[];
    if (value instanceof Uint8Array) return Array.from(value, (byte) => String.fromCharCode(byte)).join("");
    return value;
  });
}

test("the stored data shows no password, name, email, phone, file name or content", async () => {
  await maya.upload(new Blob(["the owl flies at midnight"]), "owl-plan.txt", undefined, undefined, ["night-birds"]);
  const [file] = await maya.listFiles();
  expect(file?.folder).toEqual(["night-birds"]);
  const text = await storedText();
  // The search itself works: user IDs and made-up samples can be read.
  expect(text).toContain('"maya"');
  expect(text).toContain("lena@example.com");
  for (const secret of [
    PASSWORD, DEMO_ADMIN.password, mayasCode, mayasCode.slice(0, 11), "Zelda", "Quillfeather",
    "maya@example.com", "tom@example.com", "2025550123", "2025550124", "owl-plan", "flies at midnight", "night-birds",
  ]) {
    expect(text, secret).not.toContain(secret);
  }
  if (file) await maya.deleteFile(file.id);
});

test("a login works with every name, and a wrong one gets the same refusal", async () => {
  for (const name of ["Maya", " maya@Example.com ", "+1 (202) 555-0123"]) {
    maya = await logIn(name, PASSWORD);
    expect(maya.username).toBe("maya");
  }
  for (const [name, password] of [["maya", NEW_PASSWORD], ["nobody", PASSWORD], ["lena", PASSWORD]] as const) {
    await expect(logIn(name, password)).rejects.toMatchObject({ status: 401, code: "login_failed" });
  }
  expect(await maya.account()).toMatchObject({ firstName: "Zelda", email: "maya@example.com" });
});

test("a user ID, email or phone number belongs to one account", async () => {
  const fresh = account("fresh", "+12025550199");
  for (const [change, code] of [
    [{ username: "tom" }, "username_taken"],
    [{ username: "lena" }, "username_taken"],
    [{ username: "admin" }, "username_taken"],
    [{ email: "tom@example.com" }, "email_taken"],
    [{ phone: "+12025550124" }, "phone_taken"],
    [{ email: undefined }, "contact_needed"],
    [{ inviteToken: "x".repeat(43) }, "invite_not_valid"],
  ] as const) {
    await expect(signUp({ ...fresh, ...change }), code).rejects.toMatchObject({ code });
  }
});

test("the server refuses the file requests of an admin, and admin requests of a user", async () => {
  await openMaya();
  await expect(maya.admin.listUsers()).rejects.toMatchObject({ status: 403, code: "not_allowed" });
  const admin = await openAdmin();
  await expect(admin.listFiles()).rejects.toMatchObject({ status: 403, code: "not_allowed" });
  await admin.logOut();
  const reply = await server.fetch("/users");
  expect(reply.status).toBe(401);
});

test("the admin sees no details of the visitor's accounts", async () => {
  const admin = await openAdmin();
  const users = await admin.admin.listUsers();
  const hidden = "Hidden in the online demo";
  expect(users.find(({ username }) => username === "maya")).toMatchObject({
    firstName: hidden, email: hidden, phone: hidden, state: "active", role: "user", isSample: false,
  });
  expect(users.find(({ username }) => username === "nora")).toMatchObject({ firstName: "Nora", isSample: true });
});

test("nobody can change, disable or delete the demo admin", async () => {
  const { username, password } = DEMO_ADMIN;
  const admin = await openAdmin();
  const refused = { status: 403, code: "not_allowed" };
  await expect(changePassword(admin, password, NEW_PASSWORD)).rejects.toMatchObject(refused);
  await expect(changeContact(admin, password, { email: "x@example.com" })).rejects.toMatchObject(refused);
  await expect(admin.changeName("Other", "Name")).rejects.toMatchObject(refused);
  await expect(deleteAccount(admin, password)).rejects.toMatchObject(refused);
  await expect(createRecoveryCode(admin, password)).rejects.toMatchObject(refused);
  expect((await admin.account()).recoveryCodeSaved).toBe(true);

  const invite = await inviteAdmin(admin, password);
  await expect(inviteAdmin(admin, NEW_PASSWORD)).rejects.toMatchObject({ code: "login_failed" });
  const names = { username: "second", firstName: "Ada", lastName: "Second" };
  await finish(await signUp({ ...names, inviteToken: invite.token, password: PASSWORD }));
  const second = await logIn("second", PASSWORD);
  await expect(second.admin.disableUser(server.data.adminId)).rejects.toMatchObject(refused);
  await deleteAccount(second, PASSWORD);
  expect((await logIn(username, password)).role).toBe("admin");
});

test("a person without access cannot get the pieces of a file", async () => {
  await openMaya();
  await maya.upload(new Blob(["only for maya"]), "private.txt");
  const file = await firstFile(maya);
  const tom = await logIn("tom", PASSWORD);
  await expect(tom.download(file)).rejects.toMatchObject({ status: 404 });
  await openMaya();
  await maya.share(file, await maya.findPerson("tom"));
  const receiver = await logIn("tom", PASSWORD);
  const shared = await firstFile(receiver);
  expect(await (await receiver.download(shared)).content.text()).toBe("only for maya");
  await openMaya();
  await maya.deleteFile(file.id);
});

test("changed pieces on two nodes are ignored, and a third one stops the download", async () => {
  await openMaya();
  const id = await maya.upload(new Blob(["some text"]), "damaged.txt");
  const file = await firstFile(maya);
  expect(file.id).toBe(id);
  await damage(id, "node1");
  await damage(id, "node3");
  expect(await (await maya.download(file)).content.text()).toBe("some text");
  await damage(id, "node5");
  await expect(maya.download(file)).rejects.toMatchObject({ code: "not_enough_nodes" });
});

test("uploads need four nodes", async () => {
  await openMaya();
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

test("a new email, a new password and a recovery keep the files", async () => {
  await openMaya();
  const before = await names(maya);
  await changeContact(maya, PASSWORD, { email: "new-maya@example.com" });
  await changePassword(maya, PASSWORD, NEW_PASSWORD);
  await expect(logIn("maya@example.com", NEW_PASSWORD)).rejects.toMatchObject({ code: "login_failed" });
  await expect(logIn("maya", PASSWORD)).rejects.toMatchObject({ code: "login_failed" });
  maya = await logIn("new-maya@example.com", NEW_PASSWORD);
  expect(await maya.account()).toMatchObject({ email: "new-maya@example.com", phone: "+12025550123" });

  const recovery = await recover("+12025550123", mayasCode);
  expect(recovery.username).toBe("maya");
  await finish(await recovery.setPassword(PASSWORD));
  await expect(recover("maya", mayasCode)).rejects.toMatchObject({ code: "recovery_failed" });
  await openMaya();
  expect(await names(maya)).toEqual(before);
});

test("a skipped code can be created later, and only the newest one works", async () => {
  const skipped = await signUp(account("lara", "+12025550125"));
  await skipped.skip();
  const lara = await logIn("lara", PASSWORD);
  expect((await lara.account()).recoveryCodeSaved).toBe(false);
  await lara.upload(new Blob(["kept"]), "kept.txt");
  await expect(createRecoveryCode(lara, NEW_PASSWORD)).rejects.toMatchObject({ code: "login_failed" });

  const first = await createRecoveryCode(lara, PASSWORD);
  const second = await createRecoveryCode(lara, PASSWORD);
  // Nothing has changed until a code is saved.
  expect((await lara.account()).recoveryCodeSaved).toBe(false);
  expect((await recover("lara", skipped.code)).username).toBe("lara");
  await second.finish();
  await expect(first.finish()).rejects.toMatchObject({ code: "recovery_code_expired" });
  expect((await lara.account()).recoveryCodeSaved).toBe(true);
  for (const code of [skipped.code, first.code]) {
    await expect(recover("lara", code)).rejects.toMatchObject({ code: "recovery_failed" });
  }
  // Every name still opens the keys and the encrypted details.
  for (const name of ["lara", "lara@example.com", "+12025550125"]) {
    const session = await logIn(name, PASSWORD);
    expect((await session.account()).email).toBe("lara@example.com");
    expect(await names(session)).toEqual(["kept.txt"]);
  }
  expect(await storedText()).not.toContain(second.code);
  await (await recover("lara", second.code)).setPassword(NEW_PASSWORD);
  // That page was closed before the end, so the old password still works.
  await deleteAccount(await logIn("lara", PASSWORD), PASSWORD);
});

test("a deleted account leaves nothing, and its user ID stays taken", async () => {
  await openMaya();
  const { userId } = maya;
  await expect(deleteAccount(maya, NEW_PASSWORD)).rejects.toMatchObject({ code: "login_failed" });
  await deleteAccount(maya, PASSWORD);
  const { pieces } = await openStores("readonly");
  expect(await done(pieces.count())).toBe(0);
  expect([...server.data.files.values()]).toEqual([]);
  expect(await storedText()).not.toContain('"maya"');
  expect(server.data.log.at(-1)).toMatchObject({ action: "account.deleted", targetId: userId, details: {} });
  const again = account("maya", "+12025550123");
  await expect(signUp(again)).rejects.toMatchObject({ code: "username_taken" });
  await finish(await signUp({ ...again, username: "maya2" }));
});
