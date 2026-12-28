// The browser demo, served like GitHub Pages does it: in a folder, and without security headers.
import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";

const BASE = "/securecloud-guardian";
const NOTE =
  "Demo: everything runs in your browser. The server and nodes are simulated. Do not use private files.";
const PHONE = { width: 390, height: 844 };

interface TestWindow extends Window {
  violations: string[];
  ranBlockedCode?: boolean;
}

/** Every test also checks that nothing leaves this address and that nothing was blocked. */
const test = base.extend<{ expectedViolations: string[] }>({
  expectedViolations: [[], { option: true }],
  page: async ({ page, expectedViolations }, use) => {
    const problems: string[] = [];
    page.on("request", (request) => {
      const { origin, pathname, protocol } = new URL(request.url());
      const isOwn = origin === "http://localhost:8092" && pathname.startsWith(`${BASE}/`);
      if (!isOwn && protocol !== "blob:") problems.push(`Request to ${request.url()}`);
      if (request.method() !== "GET") problems.push(`${request.method()} to ${request.url()}`);
    });
    page.on("pageerror", (error) => problems.push(error.message));
    await page.addInitScript(() => {
      const w = window as unknown as TestWindow;
      w.violations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        w.violations.push(`${event.effectiveDirective} ${event.blockedURI}`);
      });
    });
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as TestWindow).violations)).toEqual(expectedViolations);
  },
});

const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.locator(".file-name").getByText(name, { exact: true }) });

async function openAccount(page: Page, title: "Maya, a user" | "Tom, a user" | "Admin"): Promise<void> {
  await page.getByRole("button", { name: title }).click();
  const first = title === "Admin" ? "Overview" : "My files";
  await expect(page.getByRole("heading", { level: 1, name: first })).toBeVisible();
}

const start = (page: Page) => page.goto(`${BASE}/login`);

async function openPage(page: Page, title: string): Promise<void> {
  const opener = page.getByRole("button", { name: "Open the menu" });
  if (await opener.isVisible()) await opener.click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

const logOut = (page: Page) =>
  page.getByRole("complementary").getByRole("button", { name: "Log out" }).click();

const choose = (page: Page, name: string, content: string | Buffer) =>
  page.getByTestId("file-input").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(content) });

const node = (page: Page, number: number) =>
  page.getByRole("switch", { name: `Node ${String(number)}` });

async function download(page: Page, name: string): Promise<string> {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    row(page, name).getByRole("button", { name: "Download" }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync(await saved.path(), "utf8");
}

async function checkAccessibility(page: Page, what: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" | ")}`);
  expect(found, what).toEqual([]);
}

test("a file is locked, split, and opened again with two nodes down", async ({ page }) => {
  await start(page);
  await openAccount(page, "Maya, a user");
  await choose(page, "zebra-notes.txt", "stripes are black and white");
  const panel = page.getByRole("region", { name: "Uploads" });
  await expect(panel.getByText("1 of 1 parts")).toHaveCount(1);
  await expect(panel.getByText("5 of 5 pieces")).toBeVisible();
  await expect(row(page, "zebra-notes.txt")).toBeVisible();

  await page.getByRole("button", { name: "Look inside the nodes" }).click();
  const inside = page.getByRole("dialog", { name: "What the server and the nodes hold" });
  await expect(inside.getByRole("heading", { level: 3 })).toHaveCount(3);
  await expect(inside).not.toContainText("zebra");
  const pieces = inside.getByRole("region", { name: "Stored files" }).locator("section").first();
  // 27 bytes and the 16 bytes of the AES-GCM tag, divided by three.
  await expect(pieces.getByText(/^15 bytes: ([0-9a-f]{2} ){7}[0-9a-f]{2}\.\.\.$/)).toHaveCount(5);
  await page.keyboard.press("Escape");

  await node(page, 1).click();
  await node(page, 4).click();
  await expect(page.getByText("Uploads need 4 nodes, and 3 are up.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeDisabled();
  expect(await download(page, "zebra-notes.txt")).toBe("stripes are black and white");

  await node(page, 5).click();
  await row(page, "zebra-notes.txt").getByRole("button", { name: "Download" }).click();
  // The page tries three times before it gives up.
  await expect(row(page, "zebra-notes.txt").getByText("Not enough storage nodes are up.")).toBeVisible({
    timeout: 10_000,
  });
  await openPage(page, "Storage nodes");
  await expect(page.locator(".node.is-down")).toHaveCount(3);
  for (const number of [1, 4, 5]) await node(page, number).click();
  await expect(page.locator(".node.is-up")).toHaveCount(5);
});

test("two sample users share a file", async ({ page }) => {
  await start(page);
  await openAccount(page, "Maya, a user");
  await choose(page, "for-tom.txt", "hello tom");
  await row(page, "for-tom.txt").getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Username").fill("tom");
  await dialog.getByRole("button", { name: "Find" }).click();
  await dialog.getByRole("button", { name: /^Share/ }).click();
  await expect(dialog.getByRole("button", { name: /Remove/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await openPage(page, "Shared with me");
  expect(await download(page, "lemon-pasta.txt")).toContain("Lemon pasta for two");
  await logOut(page);

  await openAccount(page, "Tom, a user");
  await openPage(page, "Shared with me");
  expect(await download(page, "for-tom.txt")).toBe("hello tom");
});

test("the admin sees warnings and can disable an account, but has no files", async ({ page }) => {
  await start(page);
  await openAccount(page, "Admin");
  await openPage(page, "Activity warnings");
  await expect(page.getByText("The warnings in this demo are made-up samples")).toBeVisible();
  const warnings = page.getByRole("table", { name: "Open warnings" });
  await expect(warnings.getByRole("row")).toHaveCount(4);
  await warnings.getByRole("button", { name: "Review user nora" }).click();
  await expect(page.getByRole("dialog").getByText(/Shared a file, .* with lena/)).toHaveCount(38);
  await page.getByRole("button", { name: "Mark as handled" }).click();
  await expect(warnings.getByRole("row")).toHaveCount(3);
  await expect(page.getByRole("table", { name: "Closed warnings" }).getByText("nora")).toBeVisible();

  await openPage(page, "Users");
  await page.getByRole("button", { name: /^Disable.*tom$/ }).click();
  const question = page.getByRole("dialog");
  if (await question.isVisible()) await question.getByRole("button", { name: /^Disable/ }).click();
  await expect(page.getByRole("button", { name: /^Enable.*tom$/ })).toBeVisible();
  await logOut(page);
  await page.getByRole("button", { name: "Tom, a user" }).click();
  await expect(page.getByRole("alert")).toContainText("The admin has disabled this account.");
});

test("there is no sign-up and no password field", async ({ page }) => {
  for (const path of ["/", "/login", "/signup", "/recover"]) {
    await page.goto(BASE + path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("input")).toHaveCount(0);
    await expect(page.getByText(/create an account|forgot/i)).toHaveCount(0);
  }
  await openAccount(page, "Maya, a user");
  await openPage(page, "Account");
  await expect(page.getByText("There are no passwords in this demo.")).toBeVisible();
  await expect(page.locator("input")).toHaveCount(0);
});

test("nothing is stored, and the reset brings back the start", async ({ page, context }) => {
  await start(page);
  await openAccount(page, "Maya, a user");
  await page.getByRole("complementary").getByRole("button", { name: "Use light mode" }).click();
  await choose(page, "gone.txt", "soon gone");
  await expect(row(page, "gone.txt")).toBeVisible();
  await node(page, 2).click();
  const stored = await page.evaluate(async () => [
    localStorage.length,
    sessionStorage.length,
    (await indexedDB.databases()).length,
    (await caches.keys()).length,
  ]);
  expect(stored).toEqual([0, 0, 0, 0]);
  expect(await context.cookies()).toEqual([]);

  await page.getByRole("button", { name: "Reset the demo" }).click();
  await expect(page.getByRole("heading", { name: "Open a sample account" })).toBeVisible();
  await expect(node(page, 2)).toBeChecked();
  await openAccount(page, "Maya, a user");
  await expect(row(page, "weekend-plan.txt")).toBeVisible();
  await expect(row(page, "gone.txt")).toHaveCount(0);
});

test("files up to 5 MB work, and larger ones are refused", async ({ page }) => {
  await start(page);
  await openAccount(page, "Tom, a user");
  await expect(page.getByText("Up to 5 MB each in this demo.")).toBeVisible();
  const limit = 5 * 1024 * 1024;
  await choose(page, "too-large.bin", Buffer.alloc(limit + 1));
  await expect(page.getByText("The limit in this demo is 5 MB for each file.")).toBeVisible();
  const content = Buffer.alloc(limit, "abcdefg");
  await choose(page, "largest.bin", content);
  await expect(row(page, "largest.bin")).toBeVisible();
  await expect(page.getByText("10 of 10 pieces")).toBeVisible();
  expect(await download(page, "largest.bin")).toBe(content.toString());
  await expect(row(page, "too-large.bin")).toHaveCount(0);
});

test("an address inside the app opens the demo", async ({ page }) => {
  const reply = await page.goto(`${BASE}/admin/warnings`);
  // GitHub Pages also answers with 404 and the page.
  expect(reply?.status()).toBe(404);
  await page.getByRole("button", { name: "Admin" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Activity warnings" })).toBeVisible();
  await openPage(page, "Users");
  await expect(page).toHaveURL(`${BASE}/admin/users`);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Activity warnings" })).toBeVisible();
});

test("it works with the keyboard alone", async ({ page }) => {
  const { keyboard } = page;
  await start(page);
  await page.getByRole("button", { name: "Maya, a user" }).focus();
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "My files" })).toBeFocused();
  await node(page, 3).focus();
  await keyboard.press("Space");
  await expect(node(page, 3)).not.toBeChecked();
  await keyboard.press("Tab");
  await keyboard.press("Tab");
  await keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Look inside the nodes" })).toBeFocused();
  await keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Switched off")).toHaveCount(2);
  await keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Look inside the nodes" })).toBeFocused();
});

test.describe("the policy in the page", () => {
  test.use({ expectedViolations: ["script-src eval", "script-src-elem inline", "connect-src https://example.com/"] });

  test("blocks eval, inline scripts and other sites", async ({ page }) => {
    await start(page);
    await page.evaluate(async () => {
      const seen = (count: number) =>
        new Promise<void>((resolve) => {
          const timer = setInterval(() => {
            if ((window as unknown as TestWindow).violations.length < count) return;
            clearInterval(timer);
            resolve();
          }, 10);
        });
      // A string passed to setTimeout is eval run by the page itself, not by the test tool.
      setTimeout("window.ranBlockedCode = true", 0);
      await seen(1);
      const script = document.createElement("script");
      script.textContent = "window.ranBlockedCode = true";
      document.head.append(script);
      await seen(2);
      await fetch("https://example.com/").catch(() => undefined);
      await seen(3);
    });
    expect(await page.evaluate(() => (window as unknown as TestWindow).ranBlockedCode)).toBeUndefined();
  });
});

const PAGES = {
  "Maya, a user": ["My files", "Shared with me", "Storage nodes", "Account"],
  Admin: ["Overview", "Users", "Invites", "Activity warnings", "Audit log", "Settings"],
} as const;

for (const [size, viewport] of [["a phone", PHONE], ["a desktop", { width: 1280, height: 800 }]] as const) {
  for (const theme of ["dark", "light"]) {
    test(`every page fits ${size}, is accessible and shows the note, ${theme}`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const check = async (what: string) => {
        await expect(page.getByText(NOTE), what).toBeInViewport({ ratio: 1 });
        const sizes = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
        expect(sizes[0], what).toBeLessThanOrEqual(sizes[1] ?? 0);
        await checkAccessibility(page, what);
      };
      await page.goto(`${BASE}/`);
      if (theme === "light") await page.getByRole("button", { name: "Use light mode" }).click();
      await check("home");
      await page.getByRole("link", { name: "Log in" }).click();
      await check("accounts");
      for (const [title, pages] of Object.entries(PAGES)) {
        await openAccount(page, title as keyof typeof PAGES);
        for (const name of pages) {
          await openPage(page, name);
          await check(name);
        }
        const controls = page.getByRole("button", { name: "Controls" });
        const isClosed = (await controls.isVisible()) && (await controls.getAttribute("aria-expanded")) === "false";
        if (isClosed) await controls.click();
        await check("controls");
        await page.getByRole("button", { name: "Look inside the nodes" }).click();
        await checkAccessibility(page, "inside the nodes");
        await page.keyboard.press("Escape");
        if (isClosed) await controls.click();
        const opener = page.getByRole("button", { name: "Open the menu" });
        if (await opener.isVisible()) {
          await opener.click();
          await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Log out" }).click();
        } else await logOut(page);
      }
    });
  }
}
