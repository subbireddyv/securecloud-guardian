// Speed measurements. They are not part of the checks: scripts/measure.ps1 runs them in a copy
// of the app. Each step adds its results to /state/speed.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { logIn, openPage, saveState, signUp, type TestPage } from "./helpers";

const FILE = "/state/speed.json";
const PASSWORD = "Speed-Test-4-Files";
const PEOPLE = Array.from({ length: 10 }, (_, i) => `speed-${String(i)}`);
const MIB = 1024 * 1024;

interface Attempt {
  upload?: number;
  download?: number;
  failure?: string;
}

const save = (key: string, value: unknown) => {
  const all = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as Record<string, unknown>) : {};
  writeFileSync(FILE, JSON.stringify({ ...all, [key]: value }, null, 2));
};

type SpeedPage = TestPage & { data: Blob; hashes: string[]; hash: (blob: Blob) => Promise<string> };

/** Logs in, makes random data and does one small transfer that is not counted. */
async function prepare(browser: Browser, name: string, mib: number): Promise<Page> {
  const page = await openPage(browser);
  await logIn(page, name, PASSWORD);
  await page.evaluate(async (count) => {
    const w = window as unknown as SpeedPage;
    w.hash = async (blob) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())).join();
    const parts: Blob[] = [];
    w.hashes = [];
    for (let i = 0; i < count; i += 1) {
      const bytes = new Uint8Array(1024 * 1024);
      for (let at = 0; at < bytes.length; at += 65536) crypto.getRandomValues(bytes.subarray(at, at + 65536));
      const part = new Blob([bytes]);
      parts.push(part);
      w.hashes.push(await w.hash(part));
    }
    w.data = new Blob(parts);
    const id = await w.session.upload(new Blob(["warm up"]), "warm-up.txt");
    const file = (await w.session.listFiles()).find((listed) => listed.id === id);
    if (file) await w.session.download(file);
    await w.session.deleteFile(id);
  }, mib);
  return page;
}

/** Times are in milliseconds. The content is compared with the original outside of the times. */
const transfer = (page: Page, steps: { keep?: boolean; existing?: boolean } = {}): Promise<Attempt> =>
  page
    .evaluate(async ({ keep, existing }) => {
      const w = window as unknown as SpeedPage;
      const times: { upload?: number; download?: number } = {};
      let id = "";
      if (!existing) {
        const start = performance.now();
        id = await w.session.upload(w.data, "speed.bin");
        times.upload = performance.now() - start;
      }
      const files = await w.session.listFiles();
      const file = existing ? files[0] : files.find((listed) => listed.id === id);
      if (!file) throw new Error("The file was not listed");
      const start = performance.now();
      const { content } = await w.session.download(file);
      times.download = performance.now() - start;
      let same = content.size === w.data.size;
      for (let i = 0; i < w.hashes.length; i += 1) {
        same &&= (await w.hash(content.slice(i * 1048576, (i + 1) * 1048576))) === w.hashes[i];
      }
      if (!same) throw new Error("The content was not the same");
      if (!keep && !existing) await w.session.deleteFile(file.id);
      return times;
    }, steps)
    .catch((error: unknown) => ({ failure: String(error).split("\n")[0] ?? "unknown" }));

async function prepareDownload(browser: Browser): Promise<Page> {
  const page = await openPage(browser);
  await logIn(page, "speed-1", PASSWORD);
  await page.evaluate(
    ([hashes, size]) => {
      const w = window as unknown as SpeedPage;
      w.hash = async (blob) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())).join();
      w.hashes = hashes;
      w.data = { size } as Blob;
    },
    [JSON.parse(readFileSync("/state/kept.json", "utf8")) as string[], 100 * MIB] as const,
  );
  // One download that is not counted.
  await transfer(page, { existing: true });
  return page;
}

test("accounts @setup", async ({ browser }) => {
  const admin = await openPage(browser);
  await signUp(admin, process.env["ADMIN_INVITE"], "speed-admin", PASSWORD);
  for (const name of PEOPLE) await signUp(await openPage(browser), undefined, name, PASSWORD);
  saveState({}, true);
  save("browser", browser.version());
});

for (const [mib, times] of [[1, 10], [10, 10], [100, 5], [512, 5]] as const) {
  test(`${String(mib)} MiB @sizes`, async ({ browser }) => {
    test.setTimeout(1_500_000);
    const page = await prepare(browser, "speed-0", mib);
    const attempts: Attempt[] = [];
    for (let i = 0; i < times; i += 1) {
      attempts.push(await transfer(page));
      save(`${String(mib)} MiB`, attempts);
      // The server deletes the pieces of the last file in the background.
      await new Promise((done) => setTimeout(done, 2000));
    }
  });
}

for (const users of [1, 5, 10]) {
  test(`${String(users)} users at the same time @users`, async ({ browser }) => {
    test.setTimeout(600_000);
    const pages: Page[] = [];
    for (const name of PEOPLE.slice(0, users)) pages.push(await prepare(browser, name, 10));
    const rounds: Attempt[][] = [];
    for (let i = 0; i < 5; i += 1) {
      const all = await Promise.all(pages.map((page) => transfer(page)));
      rounds.push(all);
      save(`${String(users)} users`, rounds);
      await new Promise((done) => setTimeout(done, 2000));
    }
  });
}

test("a 100 MiB file that stays @keep", async ({ browser }) => {
  test.setTimeout(300_000);
  const page = await prepare(browser, "speed-1", 100);
  const kept = await transfer(page, { keep: true });
  expect(kept.failure).toBeUndefined();
  const hashes = await page.evaluate(() => (window as unknown as SpeedPage).hashes);
  writeFileSync("/state/kept.json", JSON.stringify(hashes));
});

test("download the file that stays @kept", async ({ browser }) => {
  test.setTimeout(600_000);
  const label = process.env["LABEL"];
  if (!label) throw new Error("LABEL is missing");
  const page = await prepareDownload(browser);
  const attempts: Attempt[] = [];
  for (let i = 0; i < 5; i += 1) {
    attempts.push(await transfer(page, { existing: true }));
    save(label, attempts);
  }
});

test("more files for the repair @fill", async ({ browser }) => {
  test.setTimeout(600_000);
  const page = await prepare(browser, "speed-2", 100);
  for (let i = 0; i < 4; i += 1) expect((await transfer(page, { keep: true })).failure).toBeUndefined();
});
