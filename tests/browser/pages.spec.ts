import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { readState } from "./helpers";

const FIRST = "quarterly-salaries-zebra.txt";

const card = (page: Page, name: string) =>
  page.locator(".card").filter({ has: page.getByRole("heading", { name, exact: true }) });

async function logIn(page: Page): Promise<void> {
  await page.goto("/files");
  await page.getByLabel("Username").fill("alice");
  await page.getByLabel("Password", { exact: true }).fill(readState()["password"] ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "My files" })).toBeVisible();
  await expect(page.getByRole("heading", { name: FIRST })).toBeVisible();
}

const choose = (page: Page, name: string, content = `content of ${name}`) =>
  page.getByTestId("file-input").setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(content),
  });

/** Drops a file of zeros, as a mouse would. */
const drop = (page: Page, name: string, size: number) =>
  page.evaluate(
    ([fileName, bytes]) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], fileName));
      const zone = document.querySelector(".drop-zone");
      for (const type of ["dragover", "drop"]) {
        zone?.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
      }
    },
    [name, size] as const,
  );

async function deleteFile(page: Page, name: string): Promise<void> {
  await card(page, name).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(card(page, name)).toHaveCount(0);
}

async function checkAccessibility(page: Page, what: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" | ")}`);
  expect(found, what).toEqual([]);
}

test("the home page shows the real state of the nodes", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("All 5 nodes are up.")).toBeVisible();
  await expect(page.locator(".node.is-up")).toHaveCount(5);
  await page.route("**/api/health/ready", (route) => route.abort());
  await page.reload();
  await expect(page.getByText("so the state of the nodes is unknown")).toBeVisible();
  await expect(page.locator(".node.is-up")).toHaveCount(0);
});

test("everything works with the keyboard alone", async ({ page }) => {
  const { keyboard } = page;
  // Watching starts before the page is used. Otherwise the file window can open unnoticed.
  page.on("filechooser", (chooser) => {
    void chooser.setFiles({ name: "keys.txt", mimeType: "", buffer: Buffer.from("x") });
  });
  await page.goto("/");
  await keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the content" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Skip to the content" })).toBeInViewport();
  await keyboard.press("Tab");
  await keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Log in" })).toBeFocused();
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeFocused();

  await keyboard.press("Tab");
  await keyboard.type("alice");
  await keyboard.press("Tab");
  await keyboard.type("wrong");
  await keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("The username or password is wrong.");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await keyboard.type(readState()["password"] ?? "");
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "My files" })).toBeFocused();

  await keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Choose files" })).toBeFocused();
  await keyboard.press("Enter");
  await expect(card(page, "keys.txt")).toBeVisible();

  await card(page, "keys.txt").getByRole("button", { name: "Delete" }).focus();
  await keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Delete this file?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(card(page, "keys.txt").getByRole("button", { name: "Delete" })).toBeFocused();
  await keyboard.press("Enter");
  await keyboard.press("Tab");
  await keyboard.press("Enter");
  await expect(card(page, "keys.txt")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Stored files" })).toBeFocused();
});

test("login does not freeze the page and leaves nothing behind", async ({ page }) => {
  await page.goto("/files");
  await page.evaluate(() => {
    const w = window as unknown as { longest: number };
    w.longest = 0;
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      w.longest = Math.max(w.longest, now - last);
      last = now;
    }, 5);
  });
  const worker = page.waitForEvent("worker");
  await page.getByLabel("Username").fill("alice");
  await page.getByLabel("Password", { exact: true }).fill(readState()["password"] ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
  expect((await worker).url()).toContain("passwordWorker");
  await expect(page.getByRole("heading", { name: FIRST })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { longest: number }).longest)).toBeLessThan(200);

  const left = await page.evaluate(async () => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    databases: await indexedDB.databases(),
    address: location.pathname + location.search + location.hash,
    cookies: document.cookie,
    fields: document.querySelectorAll("input[type=password]").length,
  }));
  expect(left).toEqual({
    local: [], session: [], databases: [], address: "/files", cookies: "", fields: 0,
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeVisible();
});

test("a dropped file is locked, split and stored with real counts", async ({ page }) => {
  await logIn(page);
  // Holds the second chunk, so the state after the first one can be seen.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/chunks/1", async (route) => {
    await held;
    await route.continue();
  });
  await drop(page, "dropped.bin", 9 * 1024 * 1024);
  const panel = page.getByRole("region", { name: "Uploads" });
  await expect(panel).toContainText("2 of 3 parts, in this browser");
  await expect(panel).toContainText("1 of 3 parts, 5 pieces each");
  await expect(panel).toContainText("5 of 15 pieces confirmed by the nodes");
  await expect(card(page, "dropped.bin")).toHaveCount(0);

  // The upload goes on while the visitor looks at another page.
  await page.getByRole("link", { name: "SecureCloud Guardian" }).click();
  release();
  await page.getByRole("link", { name: "My files", exact: true }).click();
  await expect(panel).toContainText("15 of 15 pieces confirmed by the nodes");
  await expect(card(page, "dropped.bin")).toContainText("Safe. 5 of 5 pieces can be reached.");
  await deleteFile(page, "dropped.bin");
});

test("a download gives the same file under a safe name", async ({ page }) => {
  await logIn(page);
  await choose(page, "bill\u202Efdp.exe", "original content");
  const bill = page.locator(".card").filter({ hasText: "fdp.exe" });
  await expect(bill.getByRole("heading")).toHaveText("billU+202Efdp.exe");
  await expect(bill.locator(".type")).toHaveText("EXE");
  expect(await page.locator("body").textContent()).not.toContain("\u202E");
  const waiting = page.waitForEvent("download");
  await bill.getByRole("button", { name: "Download" }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe("bill_fdp.exe");
  expect(readFileSync(await download.path(), "utf8")).toBe("original content");
  await deleteFile(page, "billU+202Efdp.exe");
});

test("a damaged file is refused with a clear message", async ({ page }) => {
  await logIn(page);
  let downloads = 0;
  page.on("download", () => (downloads += 1));
  await page.route("**/chunks/0", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    body[5] = (body[5] ?? 0) ^ 1;
    await route.fulfill({ response, body });
  });
  await card(page, FIRST).getByRole("button", { name: "Download" }).click();
  await expect(card(page, FIRST).getByRole("alert")).toContainText("damaged or was changed");
  expect(downloads).toBe(0);
});

test("upload problems have clear messages", async ({ page }) => {
  await logIn(page);
  const panel = page.getByRole("region", { name: "Uploads" });
  for (const [status, detail, message] of [
    [413, "storage_limit_reached", "There is no space left in your storage."],
    [429, "too_many_requests", "Too many requests. Wait one minute"],
    [503, "not_enough_nodes", "Not enough storage nodes are up."],
  ] as const) {
    await page.route("**/api/uploads", (route) => route.fulfill({ status, json: { detail } }));
    await choose(page, `${detail}.txt`);
    await expect(panel).toContainText(message);
    await page.unroute("**/api/uploads");
  }
  await page.getByRole("button", { name: "Clear this list" }).click();
  await expect(panel).toHaveCount(0);
});

test("a large file needs a confirmation, and one over the limit is refused", async ({ page }) => {
  await logIn(page);
  await drop(page, "large.bin", 101 * 1024 * 1024);
  const dialog = page.getByRole("dialog", { name: "This is a large file" });
  await expect(dialog).toContainText("may need about 2 GB");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("region", { name: "Uploads" })).toHaveCount(0);

  await page.evaluate(() => {
    Object.defineProperty(File.prototype, "size", { value: 512 * 1024 * 1024 + 1 });
  });
  await choose(page, "too-large.bin");
  await dialog.getByRole("button", { name: "Upload anyway" }).click();
  await expect(page.getByText("This file is too large.")).toBeVisible();
});

test("an ended session leads back to the login with a reason", async ({ page }) => {
  await logIn(page);
  await page.context().clearCookies();
  await choose(page, "too-late.txt");
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Your login has ended.");
});

test("the pages fit a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.goto("/");
  expect(await overflow()).toBe(0);
  await page.goto("/files");
  expect(await overflow()).toBe(0);
  await logIn(page);
  expect(await overflow()).toBe(0);
  await choose(page, `${"long-name-".repeat(20)}.txt`);
  await expect(page.locator(".card")).toHaveCount(2);
  expect(await overflow()).toBe(0);
  await deleteFile(page, `${"long-name-".repeat(20)}.txt`);
});

test("reduced motion stops every animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  // The picture shows its last moment: the pieces are in the nodes.
  await expect(page.locator(".story-open")).toHaveCSS("opacity", "0");
  await expect(page.locator(".story-courier").first()).toHaveCSS("opacity", "1");
});

test("the chosen theme stays after a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("button", { name: "Use dark mode" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe('{"theme":"dark"}');
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    test(`accessibility rules, ${colorScheme}, ${String(width)} wide`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.getByText("All 5 nodes are up.")).toBeVisible();
      await checkAccessibility(page, "home");
      await page.goto("/files");
      await checkAccessibility(page, "login");
      await logIn(page);
      await choose(page, "checked.txt");
      await expect(card(page, "checked.txt")).toBeVisible();
      await checkAccessibility(page, "files after an upload");
      await card(page, "checked.txt").getByRole("button", { name: "Delete" }).click();
      await checkAccessibility(page, "delete dialog");
      await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
      await expect(card(page, "checked.txt")).toHaveCount(0);
    });
  }
}

test("one node down: the page says so, and that the files are safe @one-down", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("4 of 5 nodes are up. Files can still be opened and uploaded.")).toBeVisible();
  await logIn(page);
  const health = page.getByRole("region", { name: "Node 2 is down" });
  await expect(health).toContainText("Your files are safe.");
  await expect(health).toContainText("You can still upload.");
  await expect(card(page, FIRST)).toContainText("Safe. 4 of 5 pieces can be reached.");
  await choose(page, "during-problem.txt");
  await expect(page.getByRole("region", { name: "Uploads" })).toContainText("Node 2 did not store every piece.");
  await expect(card(page, "during-problem.txt")).toContainText("4 of 5");
  await checkAccessibility(page, "files with a node down");
  await deleteFile(page, "during-problem.txt");
});

test("two nodes down: files open, uploads wait @two-down", async ({ page }) => {
  await logIn(page);
  const health = page.getByRole("region", { name: "Node 2 and Node 4 are down" });
  await expect(health).toContainText("Your files are safe.");
  await expect(health).toContainText("No spare piece is left");
  await expect(health).toContainText("Uploads wait until 4 nodes are up.");
  await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
  await expect(card(page, FIRST)).toContainText("no spare piece is left");
  const waiting = page.waitForEvent("download");
  await card(page, FIRST).getByRole("button", { name: "Download" }).click();
  expect(await (await waiting).failure()).toBeNull();
});
