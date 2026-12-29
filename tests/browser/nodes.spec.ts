// scripts/check.ps1 stops, changes and repairs nodes between these tests.
import { readFileSync, writeFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import { logIn, openPage, readState, type TestPage } from "./helpers";

let page: Page;

test.beforeEach(async ({ browser }) => {
  page = await openPage(browser);
  await logIn(page, "alice", readState()["password"] ?? "");
});

const upload = (name: string) =>
  page.evaluate(async (fileName) => {
    const { session } = window as unknown as TestPage;
    return session.upload(new Blob([`content of ${fileName}`]), fileName).then(
      () => "saved",
      (error: { code?: string }) => error.code,
    );
  }, name);

/** Downloads every file and returns the names, with "!" for those that need repair. */
const downloadAll = () =>
  page.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const names: string[] = [];
    for (const file of await session.listFiles()) {
      const { details } = await session.download(file);
      names.push(details.name + (file.missingPieces.length ? "!" : ""));
    }
    return names.sort();
  });

const FIRST = "quarterly-salaries-zebra.txt";

test("one node down @one-down", async () => {
  expect(await upload("with-four-nodes.txt")).toBe("saved");
  expect(await downloadAll()).toEqual([FIRST, "with-four-nodes.txt!"]);
});

test("two nodes down @two-down", async () => {
  expect(await upload("with-three-nodes.txt")).toBe("not_enough_nodes");
  expect(await downloadAll()).toEqual([FIRST, "with-four-nodes.txt!"]);
});

test("a changed node, before the repair @changed", async () => {
  expect(await downloadAll()).toEqual([FIRST, "with-four-nodes.txt!"]);
});

test("only the repaired nodes are up @repaired", async () => {
  expect(await downloadAll()).toEqual([FIRST, "with-four-nodes.txt"]);
});

test("every file opens after a restore from a backup @restored", async () => {
  expect(await downloadAll()).toEqual(expect.arrayContaining([FIRST, "with-four-nodes.txt"]));
  expect(await upload("after-the-restore.txt")).toBe("saved");
});

test("ten uploads and then ten downloads at once @load", async () => {
  test.setTimeout(100_000);
  const failed = await page.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const data = new Blob([new Uint8Array(24 * 1024 * 1024)]);
    const ids = await Promise.all(
      Array.from({ length: 10 }, (_, number) => session.upload(data, `load-${String(number)}`)),
    );
    let count = 0;
    await Promise.all(
      ids.map(async (id) => {
        for (let request = 0; request < 30; request += 1) {
          const reply = await fetch(`/api/files/${id}/chunks/${String(request % 6)}`);
          await reply.arrayBuffer();
          if (!reply.ok) count += 1;
        }
      }),
    );
    for (const id of ids) await session.deleteFile(id);
    return count;
  });
  expect(failed).toBe(0);
});

test("a file of 400 MiB @large", async () => {
  test.setTimeout(600_000);
  const result = await page.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const part = 4 * 1024 * 1024;
    const hash = async (blob: Blob) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())).join();
    const parts: Blob[] = [];
    const hashes: string[] = [];
    for (let i = 0; i < 100; i += 1) {
      const bytes = new Uint8Array(part);
      for (let offset = 0; offset < part; offset += 65536) {
        crypto.getRandomValues(bytes.subarray(offset, offset + 65536));
      }
      parts.push(new Blob([bytes]));
      hashes.push(await hash(parts[i] as Blob));
    }
    const id = await session.upload(new Blob(parts), "large.bin");
    const file = (await session.listFiles()).find((listed) => listed.id === id);
    if (!file) throw new Error("The file was not listed");
    const { content } = await session.download(file);
    let same = content.size === 100 * part;
    for (let i = 0; i < 100; i += 1) {
      same &&= (await hash(content.slice(i * part, (i + 1) * part))) === hashes[i];
    }
    await session.deleteFile(id);
    return { size: content.size, same };
  });
  expect(result).toEqual({ size: 400 * 1024 * 1024, same: true });
  writeFileSync("/state/browser-peak", readFileSync("/sys/fs/cgroup/memory.peak"));
});
