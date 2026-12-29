import { createServer } from "node:http";

import { expect, test, type Page } from "@playwright/test";

import { detailsOf, logIn, openPage, saveState, signUp, type TestPage } from "./helpers";

test.describe.configure({ mode: "serial" });

const ADMIN = { name: "test-admin", password: "admin password 7Qw!x" };
const ALICE = { name: "alice", password: "alice first password 9Zt#" };
const BOB = { name: "bob", password: "bob password 4Lm$k" };
const NEW_PASSWORD = "alice second password 2Rv%";
const FILE_NAME = "quarterly-salaries-zebra.txt";
const MARKER = "TOP-SECRET-CONTENT-MARKER-81723";
const SIZE = 4 * 1024 * 1024 + 1;

let admin: Page;
let alice: Page;
let bob: Page;
let aliceCode: string;
let fileId: string;

/** The error code of a call that must fail. */
const failure = (page: Page, call: (w: TestPage) => Promise<unknown>) =>
  page.evaluate(`(${call.toString()})(window).then(() => "none", (e) => e.code ?? e.name)`);

test.beforeAll(async ({ browser }) => {
  [admin, alice, bob] = [await openPage(browser), await openPage(browser), await openPage(browser)];
});

test("the first admin signs up with the invite from the command", async () => {
  const invite = process.env["ADMIN_INVITE"] ?? "";
  const result = await admin.evaluate(
    async ([account, somebodyElse]) => {
      const { api } = window as unknown as TestPage;
      const attempt = (call: Promise<unknown>) =>
        call.then(
          () => "none",
          (error: { code?: string; name: string }) => error.code ?? error.name,
        );
      const recovery = await api.signUp(account);
      const groups = recovery.code.split("-");
      const right = recovery.askedGroups.map((position) => groups[position] ?? "");
      const beforeCheck = await attempt(api.logIn(account.username, account.password));
      const wrongGroups = await attempt(recovery.confirm(["AAAA", "BBBB", "CCCC"]));
      await recovery.confirm(right.map((group) => ` ${group.toLowerCase()} `));
      const inviteAgain = await attempt(api.signUp({ ...account, ...somebodyElse }));
      return { beforeCheck, wrongGroups, inviteAgain, asked: recovery.askedGroups.length };
    },
    [
      { ...detailsOf(ADMIN.name), password: ADMIN.password, inviteToken: invite },
      detailsOf("somebody-else"),
    ] as const,
  );
  expect(result).toEqual({
    beforeCheck: "login_failed",
    wrongGroups: "RecoveryCodeError",
    inviteAgain: "invite_not_valid",
    asked: 3,
  });
  await logIn(admin, ADMIN.name, ADMIN.password);
});

test("one person signs up without an invite and one with an invite", async () => {
  const invite = await admin.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    return (await session.admin.createInvite()).token;
  });
  aliceCode = await signUp(alice, undefined, "  Alice ", ALICE.password);
  await signUp(bob, invite, BOB.name, BOB.password);
  await logIn(alice, "ALICE", ALICE.password);
  await logIn(bob, BOB.name, BOB.password);
  const roles = await Promise.all(
    [alice, bob].map((page) => page.evaluate(() => (window as unknown as TestPage).session.role)),
  );
  expect(roles).toEqual(["user", "user"]);
});

test("a wrong password and an unknown name give the same error", async () => {
  for (const name of [ALICE.name, "nobody-here"]) {
    expect(
      await failure(alice, new Function("w", `return w.api.logIn("${name}", "wrong")`) as never),
    ).toBe("login_failed");
  }
});

test("a file can be uploaded, listed and downloaded", async () => {
  const result = await alice.evaluate(
    async ([name, marker, size]) => {
      const { session, api } = window as unknown as TestPage;
      const content = new Uint8Array(size).fill(65);
      content.set(new TextEncoder().encode(marker), size - 40);
      const progress: unknown[] = [];
      const file = new Blob([content], { type: "text/plain" });
      const id = await session.upload(file, name, (done) => progress.push(done));
      const [listed] = await session.listFiles();
      if (!listed?.opened) throw new Error("The file was not listed");
      const { details, content: received } = await session.download(listed);
      const bytes = new Uint8Array(await received.arrayBuffer());
      const entry = (await (await fetch("/api/files")).json())[0] as { wrappedKey: string };
      const chunk = await (await fetch(`/api/files/${id}/chunks/0`)).arrayBuffer();
      return {
        id,
        progress,
        details,
        same: bytes.length === size && bytes.every((byte, i) => byte === content[i]),
        fileKey: api.toBase64Url(listed.opened.access.fileKey),
        wrappedKey: entry.wrappedKey,
        chunkStart: api.toBase64Url(new Uint8Array(chunk).slice(0, 48)),
      };
    },
    [FILE_NAME, MARKER, SIZE] as const,
  );
  expect(result.details).toEqual({ name: FILE_NAME, type: "text/plain", size: SIZE, chunks: 2 });
  const nodes = (count: number) =>
    Object.fromEntries([1, 2, 3, 4, 5].map((node) => [`node${String(node)}`, count]));
  expect(result.progress).toEqual([
    { chunks: 2, locked: 1, stored: 0, piecesOn: {} },
    { chunks: 2, locked: 1, stored: 1, piecesOn: nodes(1) },
    { chunks: 2, locked: 2, stored: 1, piecesOn: nodes(1) },
    { chunks: 2, locked: 2, stored: 2, piecesOn: nodes(2) },
  ]);
  expect(result.same).toBe(true);
  fileId = result.id;
  saveState({ ...result, details: "", same: "", progress: "" } as never, true);
});

test("the receiver can open a shared file", async () => {
  const shared = await alice.evaluate(async () => {
    const { api, session } = window as unknown as TestPage;
    const receiver = await session.findPerson("Bob");
    const [file] = await session.listFiles();
    if (!file) throw new Error("no file");
    await session.share(file, receiver);
    return { fingerprint: await api.fingerprintOf(receiver), shares: await session.listShares(file.id) };
  });
  expect(shared.fingerprint).toMatch(/^[0-9a-f]{40}$/);
  expect(shared.shares.map((share) => share.username)).toEqual(["bob"]);

  const received = await bob.evaluate(async (marker) => {
    const { session } = window as unknown as TestPage;
    const [file] = await session.listFiles();
    if (!file) throw new Error("no file");
    const { details, content } = await session.download(file);
    return {
      name: details.name,
      size: content.size,
      hasMarker: (await content.text()).includes(marker),
      from: file.sender.username,
    };
  }, MARKER);
  expect(received).toEqual({ name: FILE_NAME, size: SIZE, hasMarker: true, from: "alice" });
});

test("a file changed by the server is not opened", async () => {
  await bob.route("**/chunks/1", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    body[0] = (body[0] ?? 0) ^ 1;
    await route.fulfill({ response, body });
  });
  expect(
    await failure(bob, async (w) => w.session.download((await w.session.listFiles())[0]!)),
  ).toBe("IntegrityError");
  await bob.unroute("**/chunks/1");
});

test("two tabs that remember keys at the same moment keep both", async () => {
  const names = await alice.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const bob = await session.findPerson("bob");
    const others = ["one", "two", "three"].map((username) => ({ ...bob, username }));
    await Promise.all(others.map((person) => session.knownKeys.remember(person)));
    return [...(await session.knownKeys.load()).keys()].sort();
  });
  expect(names).toEqual(["bob", "one", "three", "two"]);
});

test("a changed key stops the sharing until the user confirms it", async () => {
  const result = await alice.evaluate(async () => {
    const { api, session } = window as unknown as TestPage;
    const attempt = (call: Promise<unknown>) =>
      call.then(
        () => "none",
        (error: { code?: string; name: string }) => error.code ?? error.name,
      );
    const bob = await session.findPerson("bob");
    const own = await session.ownKey();
    const changed = { ...bob, publicKey: own.publicKey };
    // The server could also hide the change behind a new user ID.
    const replaced = { ...own, username: "bob" };
    const [file] = await session.listFiles();
    if (!file) throw new Error("no file");
    const states = async () => {
      const list = await session.knownKeys.load();
      return [bob, changed, replaced].map((person) => api.keyState(list, person));
    };
    const before = await states();
    const errors = [
      await attempt(session.share(file, changed)),
      await attempt(session.share(file, replaced)),
      await attempt(session.knownKeys.remember(changed, { confirmed: true })),
      await attempt(session.knownKeys.remember(changed, { confirmed: true, replaces: "other" })),
    ];
    await session.knownKeys.remember(changed, { confirmed: true, replaces: bob.publicKey });
    const after = await states();
    await session.knownKeys.remember(bob, { confirmed: true, replaces: changed.publicKey });
    return { before, errors, after, last: await states() };
  });
  expect(result).toEqual({
    before: ["not-checked", "changed", "changed"],
    errors: ["KeyChangedError", "KeyChangedError", "KeyChangedError", "KeyChangedError"],
    after: ["changed", "checked", "changed"],
    last: ["checked", "changed", "changed"],
  });
});

test("a stopped or failed upload frees its space at once", async () => {
  const result = await alice.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const used = async () => (await session.account()).usedBytes;
    const before = await used();
    const stop = new AbortController();
    const data = new Blob([new Uint8Array(9 * 1024 * 1024)]);
    const error = await session
      .upload(data, "stopped.bin", ({ stored }) => stored === 1 && stop.abort(), stop.signal)
      .then(() => "none", (e: Error) => e.name);
    return { error, freed: (await used()) === before };
  });
  expect(result).toEqual({ error: "AbortError", freed: true });
  await alice.route("**/finish", (route) => route.fulfill({ status: 500, json: {} }));
  const failed = await alice.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const before = (await session.account()).usedBytes;
    const error = await session.upload(new Blob(["x"]), "failed.txt").then(
      () => "none",
      (e: { code: string }) => e.code,
    );
    return { error, freed: (await session.account()).usedBytes === before };
  });
  expect(failed).toEqual({ error: "server_error", freed: true });
  await alice.unroute("**/finish");
});

test("a lost last reply does not lose the file", async () => {
  // The server saves the file, but the browser never hears about it.
  await alice.route("**/finish", async (route) => {
    await route.fetch();
    await route.abort();
  });
  const saved = await alice.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const id = await session.upload(new Blob(["x"]), "lost-reply.txt");
    const found = (await session.listFiles()).some((file) => file.id === id);
    await session.deleteFile(id);
    return found;
  });
  expect(saved).toBe(true);
  await alice.unroute("**/finish");
});

test("a removed receiver can no longer download", async () => {
  await bob.evaluate(async () => {
    const w = window as unknown as TestPage & { kept: unknown };
    w.kept = (await w.session.listFiles())[0];
  });
  await alice.evaluate(async (id) => {
    const { session } = window as unknown as TestPage;
    const [share] = await session.listShares(id);
    await session.removeShare(id, share?.userId ?? "");
  }, fileId);
  expect(await failure(bob, (w) => w.session.download((w as never as { kept: never }).kept))).toBe(
    "not_found",
  );
  expect(
    await bob.evaluate(async () => (await (window as unknown as TestPage).session.listFiles()).length),
  ).toBe(0);
});

test("a forgotten password can be replaced with the recovery code", async () => {
  const result = await alice.evaluate(
    async ([code, newPassword, oldPassword]) => {
      const { api, session } = window as unknown as TestPage;
      const attempt = (call: Promise<unknown>) =>
        call.then(
          () => "none",
          (error: { code?: string; name: string }) => error.code ?? error.name,
        );
      const swapped = code.startsWith("A") ? `B${code.slice(1)}` : `A${code.slice(1)}`;
      const mistyped = await attempt(api.recover("alice", swapped));
      const wrongName = await attempt(api.recover("nobody-here", code));
      const { setPassword, username } = await api.recover("Alice@example.com", code);
      const recovery = await setPassword(newPassword);
      // Nothing has changed yet, so the old password still works.
      const oldBefore = await attempt(api.logIn("alice", oldPassword));
      const groups = recovery.code.split("-");
      await recovery.confirm(recovery.askedGroups.map((position) => groups[position] ?? ""));
      return {
        newCode: recovery.code,
        errors: {
          mistyped,
          wrongName,
          username,
          oldBefore,
          oldSession: await attempt(session.listFiles()),
          oldPassword: await attempt(api.logIn("alice", oldPassword)),
          oldCode: await attempt(api.recover("alice", code)),
        },
      };
    },
    [aliceCode, NEW_PASSWORD, ALICE.password] as const,
  );
  expect(result.errors).toEqual({
    mistyped: "RecoveryCodeError",
    wrongName: "recovery_failed",
    username: "alice",
    oldBefore: "none",
    oldSession: "login_required",
    oldPassword: "login_failed",
    oldCode: "recovery_failed",
  });
  await logIn(alice, ALICE.name, NEW_PASSWORD);
  const names = await alice.evaluate(async () =>
    (await (window as unknown as TestPage).session.listFiles()).map((f) => f.opened?.details.name),
  );
  expect(names).toEqual([FILE_NAME]);
  saveState({
    password: NEW_PASSWORD,
    oldPassword: ALICE.password,
    adminPassword: ADMIN.password,
    recoveryCode: aliceCode,
    newRecoveryCode: result.newCode,
    fileName: FILE_NAME,
    marker: MARKER,
  });
});

test("only the chunk route accepts large bodies", async ({ request }) => {
  const send = async (method: "POST" | "PUT", path: string, size: number) =>
    (
      await request.fetch(path, {
        method,
        data: Buffer.alloc(size),
        headers: { Origin: "http://localhost:8090", "Content-Type": "application/json" },
      })
    ).status();
  const upload = "/api/uploads/00000000-0000-4000-8000-000000000000";
  const chunk = `${upload}/chunks/0`;
  expect(await send("PUT", chunk, 4 * 1024 * 1024 + 16)).toBe(401);
  expect(await send("PUT", chunk, 4 * 1024 * 1024 + 17)).toBe(413);
  for (const path of ["/api/login/start", `${upload}/finish`, "/api/files/x/shares"]) {
    expect(await send("POST", path, 32 * 1024 + 1)).toBe(413);
  }
});

test("a page on another localhost port cannot act for the user", async () => {
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html").end("<title>other</title>");
  }).listen(9099);
  const other = await alice.context().newPage();
  await other.goto("http://localhost:9099");
  // The cookie is sent, because all ports of localhost are the same site.
  const waiting = other.waitForResponse("http://localhost:8090/api/logout");
  await other.evaluate(() => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "http://localhost:8090/api/logout";
    document.body.append(form);
    form.submit();
  });
  const reply = await waiting;
  expect((await reply.request().allHeaders())["cookie"]).toContain("session=");
  expect(reply.status()).toBe(403);
  await other.close();
  server.close();
  expect(await failure(alice, (w) => w.session.listFiles())).toBe("none");
});

test("a disabled user is locked out at once", async () => {
  await admin.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const bobUser = (await session.admin.listUsers()).find((user) => user.username === "bob");
    await session.admin.disableUser(bobUser?.id ?? "");
  });
  expect(await failure(bob, (w) => w.session.listFiles())).toBe("login_required");
  const actions = await admin.evaluate(async () =>
    (await (window as unknown as TestPage).session.admin.readAuditLog()).map((entry) => entry.action),
  );
  expect(actions[0]).toBe("user.disabled");
  expect(actions).toContain("recovery.finished");
  // The browser notices a wrong password itself, and still tells the server.
  expect(actions).toContain("login.failed");
});
