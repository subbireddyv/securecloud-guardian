import { expect, test } from "vitest";

import type { ListedFile } from "../src/api";
import { fromField } from "../src/chosenFiles";
import { randomBytes } from "../src/crypto/bytes";
import { IntegrityError } from "../src/crypto/errors";
import { decryptFolder, encryptFolder, isSafeFolder } from "../src/crypto/folder";
import { recordKey } from "../src/crypto/records";
import { existingPath, openFolder } from "../src/folders";

const USER = "0b1c1f3e-7a42-4c55-9a58-6b1a3a1d2c10";
const FILE = "5f0f6c1e-1a4b-4a71-8a53-0a6e4f0d9b21";
const OTHER = "9a3c2d4e-5b6f-4a7b-8c9d-0e1f2a3b4c5d";

test("a folder opens only for its owner and its file", async () => {
  const masterKey = randomBytes(32);
  const key = await recordKey("folder", masterKey, USER);
  const folder = ["Photos 2026", "Été", "写真"];
  const record = await encryptFolder(key, FILE, folder);
  expect(record.length).toBe(256 + 29);
  expect(await decryptFolder(key, FILE, record)).toEqual(folder);
  expect(new TextDecoder().decode(record)).not.toContain("Photos");
  // The length does not tell how long the names are.
  expect((await encryptFolder(key, FILE, ["a"])).length).toBe(record.length);

  const strangers = [recordKey("folder", masterKey, OTHER), recordKey("known-keys", masterKey, USER)];
  for (const stranger of await Promise.all(strangers)) {
    await expect(decryptFolder(stranger, FILE, record)).rejects.toThrow(IntegrityError);
  }
  await expect(decryptFolder(key, OTHER, record)).rejects.toThrow(IntegrityError);
  const changed = record.slice();
  changed[40] = (changed[40] ?? 0) ^ 1;
  await expect(decryptFolder(key, FILE, changed)).rejects.toThrow(IntegrityError);
  await expect(decryptFolder(key, FILE, new Uint8Array([2, ...record.slice(1)]))).rejects.toThrow(IntegrityError);
});

test("folder names that point somewhere else are refused", async () => {
  const key = await recordKey("folder", randomBytes(32), USER);
  const bad: unknown[] = [
    [], [""], ["."], [".."], ["a", "..", "b"], ["a/b"], ["a\\b"], ["a\0"], ["x".repeat(256)],
    Array.from({ length: 21 }, () => "a"), Array.from({ length: 20 }, () => "x".repeat(250)), "a", [1], null,
  ];
  for (const folder of bad) {
    expect(isSafeFolder(folder), JSON.stringify(folder)).toBe(false);
    await expect(encryptFolder(key, FILE, folder as string[])).rejects.toThrow();
  }
  for (const folder of [["__proto__"], ["..."], [".git", "a b"], ["constructor"]]) {
    expect(isSafeFolder(folder)).toBe(true);
  }
});

const chosenFile = (path: string) => {
  const file = new File(["x"], path.split("/").at(-1) ?? "");
  Object.defineProperty(file, "webkitRelativePath", { value: path.includes("/") ? path : "" });
  return file;
};

test("a chosen folder keeps its structure, and bad names are left out", () => {
  const chosen = fromField(
    ["trip/a.txt", "trip/day 1/b.txt", "trip/../c.txt", "loose.txt", "trip/e\u0301/d.txt"].map(chosenFile),
  );
  expect(chosen.files.map(({ file, folder }) => [file.name, folder])).toEqual([
    ["a.txt", ["trip"]],
    ["b.txt", ["trip", "day 1"]],
    ["loose.txt", []],
    ["d.txt", ["trip", "\u00e9"]],
  ]);
  expect(chosen.refused).toEqual(["trip/../c.txt"]);
  expect(chosen.folders).toEqual(["trip"]);
  expect(fromField(Array.from({ length: 2001 }, () => chosenFile("many/x.txt"))).tooMany).toBe(true);
});

test("an open folder shows its own files and the folders inside", () => {
  const listed = (id: string, folder: string[]) => ({ id, folder }) as ListedFile;
  const files = [
    listed("root", []), listed("a", ["trip"]), listed("b", ["trip", "day 10"]),
    listed("c", ["trip", "day 2"]), listed("d", ["trip", "day 2"]), listed("p", ["__proto__"]),
  ];
  const shown = (path: string[]) => {
    const { folders, files: found } = openFolder(files, path);
    return [folders.map(({ name, files: inside }) => `${name}:${String(inside.length)}`), found.map(({ id }) => id)];
  };
  expect(shown([])).toEqual([["__proto__:1", "trip:4"], ["root"]]);
  expect(shown(["trip"])).toEqual([["day 2:2", "day 10:1"], ["a"]]);
  expect(shown(["trip", "day 2"])).toEqual([[], ["c", "d"]]);
  expect(existingPath(files, ["trip", "day 3", "x"])).toEqual(["trip"]);
  expect(existingPath(files, ["gone"])).toEqual([]);
});
