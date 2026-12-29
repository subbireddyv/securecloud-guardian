import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { fillSignUp, readState } from "./helpers";

const FIRST = "quarterly-salaries-zebra.txt";

const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.locator(".file-name").getByText(name, { exact: true }) });

const useLightMode = (page: Page) => page.addInitScript(() => localStorage.setItem("theme", "light"));

async function logIn(page: Page, name = "alice", password = readState()["password"]): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("User ID").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(password ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
  if (name === "test-admin") {
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    return;
  }
  await expect(page.getByRole("heading", { name: "My files" })).toBeVisible();
  await expect(row(page, FIRST)).toBeVisible();
}

const ADMIN_PAGES = ["Overview", "Users", "Invites", "Storage nodes", "Activity warnings", "Audit log", "Settings", "Account"];

/** Uses the side menu, or the menu behind the button on a narrow screen. */
async function openPage(page: Page, title: string): Promise<void> {
  const opener = page.getByRole("button", { name: "Open the menu" });
  if (await opener.isVisible()) await opener.click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

async function logOut(page: Page): Promise<void> {
  await page.getByRole("complementary").getByRole("button", { name: "Log out" }).click();
  await expect(page.getByText("You are logged out.")).toBeVisible();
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
  await row(page, name).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(row(page, name)).toHaveCount(0);
}

async function checkAccessibility(page: Page, what: string): Promise<void> {
  // A row that is still fading in has too little contrast for a moment.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished),
    ),
  );
  const { violations } = await new AxeBuilder({ page }).analyze();
  const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" | ")}`);
  expect(found, what).toEqual([]);
}

test("the home page shows the real state of the nodes", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("All 5 nodes are up.")).toBeVisible();
  await expect(page.locator(".hero-node.is-up")).toHaveCount(5);
  await page.route("**/api/health/ready", (route) => route.abort());
  await page.reload();
  await expect(page.getByText("so the state of the nodes is unknown")).toBeVisible();
  await expect(page.locator(".hero-node.is-up")).toHaveCount(0);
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
  for (const name of ["SecureCloud Guardian", "Features", "How it works", "Limits"]) {
    await keyboard.press("Tab");
    await expect(page.getByRole("link", { name, exact: true })).toBeFocused();
  }
  await keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Use light mode" })).toBeFocused();
  await keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Log in" })).toBeFocused();
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeFocused();

  await keyboard.press("Tab");
  await keyboard.type("alice");
  await keyboard.press("Tab");
  await keyboard.type("wrong");
  await keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Wrong user name or password.");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await keyboard.type(readState()["password"] ?? "");
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "My files" })).toBeFocused();

  await keyboard.press("Tab");
  await expect(page.getByRole("searchbox", { name: "Search files" })).toBeFocused();
  await keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Upload" })).toBeFocused();
  await keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Choose files" })).toBeFocused();
  await keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Choose a folder" })).toBeFocused();
  await keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Upload" })).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await keyboard.press("Enter");
  await keyboard.press("Enter");
  await expect(row(page, "keys.txt")).toBeVisible();

  await row(page, "keys.txt").getByRole("button", { name: "Delete" }).focus();
  await keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Delete this file?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(row(page, "keys.txt").getByRole("button", { name: "Delete" })).toBeFocused();
  await keyboard.press("Enter");
  await keyboard.press("Tab");
  await keyboard.press("Enter");
  await expect(row(page, "keys.txt")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Stored files" })).toBeFocused();
});

test("login does not freeze the page and leaves nothing behind", async ({ page }) => {
  await page.goto("/login");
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
  await page.getByLabel("User ID").fill("alice");
  await page.getByLabel("Password", { exact: true }).fill(readState()["password"] ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
  expect((await worker).url()).toContain("passwordWorker");
  await expect(row(page, FIRST)).toBeVisible();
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
  await expect(panel).toContainText("Locked in this browser2 of 3 parts");
  await expect(panel).toContainText("Split and stored1 of 3 parts");
  await expect(panel).toContainText("Confirmed by the nodes5 of 15 pieces");
  // The second chunk is on its way, so a beam goes to each node and none to the lock.
  await expect(panel.locator(".beam")).toHaveCount(5);
  await expect(panel.locator(".beam-line").first()).toHaveClass(/is-still/);
  const bars = panel.locator(".upload-picture progress");
  expect(await bars.evaluateAll((all) => all.map((bar) => (bar as HTMLProgressElement).value))).toEqual([1, 1, 1, 1, 1]);
  await expect(row(page, "dropped.bin")).toHaveCount(0);

  // The upload goes on while the visitor looks at another page.
  await page.getByRole("link", { name: "SecureCloud Guardian" }).click();
  release();
  await page.getByRole("link", { name: "Open the app" }).click();
  await expect(panel).toContainText("Confirmed by the nodes15 of 15 pieces");
  await expect(row(page, "dropped.bin")).toContainText("5 of 5Safe");
  await expect(panel.locator(".beam")).toHaveCount(0);
  await deleteFile(page, "dropped.bin");
});

test("a download gives the same file under a safe name", async ({ page }) => {
  await logIn(page);
  await choose(page, "bill\u202Efdp.exe", "original content");
  const bill = page.getByRole("row").filter({ hasText: "fdp.exe" });
  await expect(bill.locator(".file-name")).toHaveText("billU+202Efdp.exe");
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
  await row(page, FIRST).getByRole("button", { name: "Download" }).click();
  await expect(row(page, FIRST).getByRole("alert")).toContainText("damaged or was changed");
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
  await expect(panel).toContainText("No upload is running");
});

test("an upload can be cancelled, and so can one that waits", async ({ page }) => {
  await logIn(page);
  await page.route("**/chunks/1", () => {
    // Never answered, so the upload is still running when it is cancelled.
  });
  await drop(page, "running.bin", 9 * 1024 * 1024);
  await drop(page, "waiting.bin", 10);
  const panel = page.getByRole("region", { name: "Uploads" });
  await expect(panel).toContainText("Split and stored1 of 3 parts");
  const before = await page.evaluate(async () => (await (await fetch("/api/account")).json()).usedBytes);
  await panel.getByRole("button", { name: "Cancel the upload of waiting.bin" }).click();
  await panel.getByRole("button", { name: "Cancel the upload of running.bin" }).click();
  await expect(panel.getByText("Cancelled. Its space is free again.")).toHaveCount(2);
  const after = await page.evaluate(async () => (await (await fetch("/api/account")).json()).usedBytes);
  expect(before - after).toBe(9 * 1024 * 1024 + 3 * 16);
  await expect(row(page, "waiting.bin")).toHaveCount(0);
});

test("a large file needs a confirmation, and one over the limit is refused", async ({ page }) => {
  await logIn(page);
  await drop(page, "large.bin", 101 * 1024 * 1024);
  const dialog = page.getByRole("dialog", { name: "This is a large file" });
  await expect(dialog).toContainText("may need about 2 GB");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("region", { name: "Uploads" })).toContainText("No upload is running");

  await page.evaluate(() => {
    Object.defineProperty(File.prototype, "size", { value: 400 * 1024 * 1024 + 1 });
  });
  await choose(page, "too-large.bin");
  await dialog.getByRole("button", { name: "Upload anyway" }).click();
  await expect(page.getByText("This file is too large.")).toBeVisible();
});

test("a file that the browser lost is not saved, and the page says what to do", async ({ page }) => {
  await logIn(page);
  await choose(page, "lost.txt");
  const download = row(page, "lost.txt").getByRole("button", { name: "Download" });
  await expect(download).toBeVisible();
  const saved: string[] = [];
  page.on("download", (file) => saved.push(file.suggestedFilename()));
  await page.evaluate(() => {
    const w = window as unknown as { read: typeof Blob.prototype.arrayBuffer };
    w.read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = () => Promise.reject(new DOMException("lost", "NotReadableError"));
  });
  await download.click();
  await expect(row(page, "lost.txt").getByRole("alert")).toContainText("Nothing was saved. Download it again.");
  expect(saved).toEqual([]);

  await page.evaluate(() => {
    Blob.prototype.arrayBuffer = (window as unknown as { read: typeof Blob.prototype.arrayBuffer }).read;
  });
  const waiting = page.waitForEvent("download");
  await download.click();
  expect((await waiting).suggestedFilename()).toBe("lost.txt");
  await expect(row(page, "lost.txt").getByRole("alert")).toBeEmpty();
  await deleteFile(page, "lost.txt");
});

test("an ended session leads back to the login with a reason", async ({ page }) => {
  await logIn(page);
  await page.context().clearCookies();
  await choose(page, "too-late.txt");
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Your login has ended.");
});

test("the search stays in the browser", async ({ page }) => {
  await logIn(page);
  await choose(page, "holiday-plan.txt");
  await expect(row(page, "holiday-plan.txt")).toBeVisible();
  const requests: string[] = [];
  page.on("request", (request) => requests.push(`${request.url()} ${request.postData() ?? ""}`));
  const search = page.getByRole("searchbox", { name: "Search files" });
  await search.pressSequentially("HOLIDAY");
  await expect(row(page, FIRST)).toHaveCount(0);
  await expect(row(page, "holiday-plan.txt")).toBeVisible();
  await search.fill("holiday nothing");
  await expect(page.getByText("No file has that name.")).toBeVisible();
  // Long enough for the regular health check, which must be the only request.
  await expect.poll(() => requests.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(requests.filter((request) => !request.includes("/api/health/ready"))).toEqual([]);
  expect(requests.join().toLowerCase()).not.toContain("holiday");
  expect(await page.evaluate(() => location.href + JSON.stringify([localStorage, sessionStorage]))).not.toContain("holiday");
  await search.fill("");
  await expect(row(page, FIRST)).toBeVisible();
  await deleteFile(page, "holiday-plan.txt");
});

test("the menu has only pages that exist, and opens on a phone", async ({ page }) => {
  await logIn(page);
  const links = page.getByRole("navigation", { name: "Main" }).getByRole("link");
  await expect(links).toHaveText(["My files", "Shared with me", "Storage nodes", "Account"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(links).toHaveCount(0);
  const opener = page.getByRole("button", { name: "Open the menu" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(menu.getByRole("link", { name: "My files" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await menu.getByRole("link", { name: "Storage nodes" }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Storage nodes" })).toBeFocused();
});

test("the pages fit every width", async ({ page }) => {
  const checkWidths = async () => {
    for (const width of [320, 390, 768, 800, 1000, 1280]) {
      await page.setViewportSize({ width, height: 640 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${page.url()} at ${String(width)}`).toBe(0);
    }
  };
  await page.goto("/");
  await expect(page.locator(".beam")).toHaveCount(6);
  await checkWidths();
  for (const path of ["/login", "/signup", "/recover"]) {
    await page.goto(path);
    await checkWidths();
  }
  await logIn(page);
  const name = `${"long-name-".repeat(20)}.txt`;
  await choose(page, name);
  await expect(row(page, name)).toBeVisible();
  await checkWidths();
  await row(page, name).getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("dialog")).toContainText("Who has access");
  await checkWidths();
  await page.keyboard.press("Escape");
  for (const title of ["Shared with me", "Storage nodes", "Account"]) {
    await openPage(page, title);
    await checkWidths();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await openPage(page, "My files");
  await deleteFile(page, name);
  await logOut(page);
  await logIn(page, "test-admin", readState()["adminPassword"]);
  for (const title of ADMIN_PAGES) {
    await openPage(page, title);
    await checkWidths();
  }
});

test("reduced motion stops every animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  // Each beam becomes a full line, so the way to the nodes can still be seen.
  await expect(page.locator(".beam")).toHaveCount(6);
  await expect(page.locator(".beam").first()).toHaveCSS("stroke-dasharray", "none");
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("dark is the default, and the chosen theme stays after a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  await page.getByRole("button", { name: "Use light mode" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe('{"theme":"light"}');
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    test(`accessibility rules, ${theme}, ${String(width)} wide`, async ({ page }) => {
      if (theme === "light") await useLightMode(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.getByText("All 5 nodes are up.")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await checkAccessibility(page, "home");
      await page.goto("/files");
      await checkAccessibility(page, "login");
      await logIn(page);
      await choose(page, "checked.txt");
      await expect(row(page, "checked.txt")).toBeVisible();
      await checkAccessibility(page, "files after an upload");
      if (width < 500) {
        await page.getByRole("button", { name: "Open the menu" }).click();
        await checkAccessibility(page, "menu");
        await page.keyboard.press("Escape");
      }
      await row(page, "checked.txt").getByRole("button", { name: "Delete" }).click();
      await checkAccessibility(page, "delete dialog");
      await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
      await expect(row(page, "checked.txt")).toHaveCount(0);
      await row(page, FIRST).getByRole("button", { name: "Share" }).click();
      await page.getByLabel("Exact user ID").fill("nobody-here");
      await page.getByRole("button", { name: "Find" }).click();
      await expect(page.getByText("Nobody has exactly this user ID.")).toBeVisible();
      await checkAccessibility(page, "share dialog");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Account menu" }).click();
      await checkAccessibility(page, "account menu");
      await page.keyboard.press("Escape");
      for (const title of ["Shared with me", "Storage nodes", "Account"]) {
        await openPage(page, title);
        await checkAccessibility(page, title);
      }
    });

    test(`accessibility rules of the sign-up and admin pages, ${theme}, ${String(width)} wide`, async ({ page }) => {
      if (theme === "light") await useLightMode(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/signup");
      await page.getByLabel("Password", { exact: true }).fill("Half-done");
      await checkAccessibility(page, "sign-up");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByLabel("First name")).toBeFocused();
      await checkAccessibility(page, "sign-up with problems");
      await fillSignUp(page, `checks-${theme}-${String(width)}`, "Nine-9-lanterns");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByTestId("recovery-code")).toBeVisible();
      await checkAccessibility(page, "recovery code");
      await page.goto("/recover");
      await checkAccessibility(page, "recovery");
      await logIn(page, "test-admin", readState()["adminPassword"]);
      for (const title of ADMIN_PAGES) {
        await openPage(page, title);
        await checkAccessibility(page, title);
      }
      await openPage(page, "Invites");
      await page.getByRole("button", { name: "Create an invite" }).click();
      await expect(page.getByTestId("invite-code")).toBeVisible();
      await checkAccessibility(page, "a new invite");
      await page.getByRole("button", { name: /Remove the invite/ }).first().click();
      await expect(page.getByText("The invite is removed.")).toBeVisible();
      await openPage(page, "Users");
      await page.getByRole("button", { name: "Set limit for alice" }).click();
      await checkAccessibility(page, "space limit");
    });
  }
}

test("one node down: the page says so, and that the files are safe @one-down", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("4 of 5 nodes are up. Files can still be opened and uploaded.")).toBeVisible();
  // A beam goes to the lock and to four nodes. The way to the fifth is broken.
  await expect(page.locator(".beam")).toHaveCount(5);
  await expect(page.locator(".beam-line.is-broken")).toHaveCount(1);
  await expect(page.locator(".hero-node.is-down")).toContainText("Node 2Down");
  await logIn(page);
  const health = page.getByRole("region", { name: "Node 2 is down" });
  await expect(health).toContainText("Your files are safe.");
  await expect(health).toContainText("You can still upload.");
  await expect(row(page, FIRST)).toContainText("4 of 5Safe");
  await choose(page, "during-problem.txt");
  await expect(page.getByRole("region", { name: "Uploads" })).toContainText("Node 2 did not store every piece.");
  await expect(row(page, "during-problem.txt")).toContainText("4 of 5");
  await checkAccessibility(page, "files with a node down");
  await deleteFile(page, "during-problem.txt");
});

test("two nodes down: files open, uploads wait @two-down", async ({ page }) => {
  await logIn(page);
  const health = page.getByRole("region", { name: "Node 2 and Node 4 are down" });
  await expect(health).toContainText("Your files are safe.");
  await expect(health).toContainText("No spare piece is left");
  await expect(health).toContainText("Uploads wait until 4 nodes are up.");
  await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Uploads are paused" })).toBeDisabled();
  await expect(row(page, FIRST)).toContainText("3 of 5Opens, but no spare piece");
  const waiting = page.waitForEvent("download");
  await row(page, FIRST).getByRole("button", { name: "Download" }).click();
  expect(await (await waiting).failure()).toBeNull();
});
