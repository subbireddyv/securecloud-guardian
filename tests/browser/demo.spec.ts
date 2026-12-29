// The browser demo, served like GitHub Pages does it: in a folder, and without security headers.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { expect, test as base, type Page } from "@playwright/test";

import {
  checkAccessibility,
  detailsOf,
  fillSignUp,
  saveRecoveryCode,
  SKIP_WARNING,
  skipRecoveryCode,
} from "./helpers";

const BASE = "/securecloud-guardian";
const NOTE =
  "Demo version: your account and files stay only in this browser. Do not use private files or a password from another site.";
const PASSWORD = "Seven-Blue-kites-7";
const ADMIN = { name: "admin", password: "Demo@Cloud2026" };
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

const start = (page: Page) => page.goto(`${BASE}/login`);

async function typeLogin(page: Page, name: string, password: string): Promise<void> {
  await page.getByLabel("User ID").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

async function logIn(page: Page, name = "maya", password = PASSWORD): Promise<void> {
  await start(page);
  await typeLogin(page, name, password);
  const first = name === ADMIN.name ? "Overview" : "My files";
  await expect(page.getByRole("heading", { level: 1, name: first })).toBeVisible();
}

const logInAsAdmin = (page: Page) => logIn(page, ADMIN.name, ADMIN.password);

/** With the real pages, as a visitor does it. Returns the recovery code. */
async function createAccount(page: Page, name: string): Promise<string> {
  await page.goto(`${BASE}/signup`);
  await fillSignUp(page, name, PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  const code = await saveRecoveryCode(page);
  await expect(page.getByText("Your account is ready. Log in to start.")).toBeVisible();
  return code;
}

async function openNewAccount(page: Page, name = "maya"): Promise<string> {
  const code = await createAccount(page, name);
  await logIn(page, name);
  return code;
}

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

/** Everything that this page has stored in the browser, as text. */
const storedText = (page: Page) =>
  page.evaluate(async () => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => {
          resolve(request.result);
        };
        request.onerror = () => {
          reject(new Error("IndexedDB failed"));
        };
      });
    const parts: string[] = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
    for (const { name = "" } of await indexedDB.databases()) {
      const database = await done(indexedDB.open(name));
      for (const store of database.objectStoreNames) {
        const objects = database.transaction(store).objectStore(store);
        const all = [await done(objects.getAllKeys()), await done(objects.getAll())];
        parts.push(
          JSON.stringify(all, (_, value: unknown) => {
            if (value instanceof Map || value instanceof Set) return [...value] as unknown[];
            if (value instanceof Uint8Array) return Array.from(value, (b) => String.fromCharCode(b)).join("");
            return value;
          }),
        );
      }
      database.close();
    }
    return parts.join("\n");
  });

test("a file is locked, split, and opened again with two nodes down", async ({ page }) => {
  test.setTimeout(40_000);
  await openNewAccount(page);
  await choose(page, "zebra-notes.txt", "stripes are black and white");
  const panel = page.getByRole("region", { name: "Uploads" });
  await expect(panel.getByText("1 of 1 parts")).toHaveCount(1);
  await expect(panel.getByText("5 of 5 pieces")).toBeVisible();
  await expect(row(page, "zebra-notes.txt")).toBeVisible();

  await openPage(page, "Storage nodes");
  await page.getByRole("button", { name: "Look inside the nodes" }).click();
  const inside = page.getByRole("dialog", { name: "What the server and the nodes hold" });
  await expect(inside.getByRole("heading", { level: 3 })).toHaveCount(1);
  await expect(inside).not.toContainText("zebra");
  const pieces = inside.getByRole("region", { name: "Stored files" }).locator("section").first();
  // 27 bytes and the 16 bytes of the AES-GCM tag, divided by three.
  await expect(pieces.getByText(/^15 bytes: ([0-9a-f]{2} ){7}[0-9a-f]{2}\.\.\.$/)).toHaveCount(5);
  await page.keyboard.press("Escape");

  await node(page, 1).click();
  await node(page, 4).click();
  await expect(page.locator(".node.is-down")).toHaveCount(2);
  await openPage(page, "My files");
  await expect(page.getByText("Uploads need 4 nodes, and 3 are up.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeDisabled();
  expect(await download(page, "zebra-notes.txt")).toBe("stripes are black and white");

  await openPage(page, "Storage nodes");
  await node(page, 5).click();
  await expect(page.locator(".node.is-down")).toHaveCount(3);
  await openPage(page, "My files");
  await row(page, "zebra-notes.txt").getByRole("button", { name: "Download" }).click();
  // The page tries three times before it gives up.
  await expect(row(page, "zebra-notes.txt").getByText("Not enough storage nodes are up.")).toBeVisible({
    timeout: 10_000,
  });
  await openPage(page, "Storage nodes");
  for (const number of [1, 4, 5]) await node(page, number).click();
  await expect(page.locator(".node.is-up")).toHaveCount(5);
});

test("the account and its files are there after a reload, and only in a locked form", async ({ page, context }) => {
  test.setTimeout(40_000);
  const code = await openNewAccount(page);
  await choose(page, "owl-plan.txt", "the owl flies at midnight");
  await expect(row(page, "owl-plan.txt")).toBeVisible();
  await page.getByRole("complementary").getByRole("button", { name: "Use light mode" }).click();

  // The keys are only in the memory of the page, so a reload asks for the password again.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeVisible();
  const { email, phone, lastName } = detailsOf("maya");
  const text = await storedText(page);
  expect(text).toContain('"maya"');
  expect(text).toContain("lena@example.com");
  for (const secret of [
    PASSWORD, ADMIN.password, code, code.slice(0, 11), "Maya", lastName, email, phone, phone.slice(1), "owl-plan", "flies at midnight",
  ]) {
    expect(text, secret).not.toContain(secret);
  }
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(["securecloud-guardian-demo-theme"]);
  expect(await page.evaluate(async () => [sessionStorage.length, (await caches.keys()).length])).toEqual([0, 0]);
  expect(await context.cookies()).toEqual([]);

  await typeLogin(page, email.toUpperCase(), PASSWORD);
  expect(await download(page, "owl-plan.txt")).toBe("the owl flies at midnight");
  await openPage(page, "Account");
  for (const detail of [email, phone, `Maya ${lastName}`]) await expect(page.getByText(detail)).toBeVisible();
});

test("wrong names and wrong passwords get the same answer", async ({ page }) => {
  await createAccount(page, "maya");
  for (const [name, password] of [
    ["maya", "Nine-Red-lamps-9"],
    ["nobody", PASSWORD],
    ["nobody@example.com", PASSWORD],
    ["lena", PASSWORD],
  ] as const) {
    await typeLogin(page, name, password);
    await expect(page.getByRole("alert")).toHaveText("Wrong user name or password.");
    await page.reload();
  }
});

test("the recovery code opens the account again", async ({ page }) => {
  test.setTimeout(40_000);
  const code = await openNewAccount(page);
  await choose(page, "kept.txt", "still here");
  await expect(row(page, "kept.txt")).toBeVisible();
  await page.goto(`${BASE}/recover`);
  await page.getByLabel("User ID").fill(detailsOf("maya").phone);
  await page.getByLabel("Recovery code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("New password").fill("Eight-Green-boats-8");
  await page.getByRole("button", { name: "Continue" }).click();
  await saveRecoveryCode(page);
  await expect(page.getByText("Your new password is saved. Log in with it.")).toBeVisible();
  await logIn(page, "maya", "Eight-Green-boats-8");
  expect(await download(page, "kept.txt")).toBe("still here");
});

test("a skipped recovery code brings a reminder until a new code is saved", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`${BASE}/signup`);
  await fillSignUp(page, "maya", PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  const skipped = await skipRecoveryCode(page);
  await expect(page.getByText("Your account is ready. Log in to start.")).toBeVisible();
  const reminder = page.getByRole("region", { name: "Reminder" });
  await logIn(page);
  await reminder.getByRole("button", { name: "Not now" }).click();
  await expect(reminder).toHaveCount(0);
  await logOut(page);
  await logIn(page);
  await reminder.getByRole("link", { name: "Create one on the Account page" }).click();
  await expect(page.getByText("You skipped it")).toBeVisible();
  await expect(page.getByText(SKIP_WARNING)).toBeVisible();
  await page.getByRole("button", { name: "Create a new code" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Current password").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Continue" }).click();
  const code = await saveRecoveryCode(page);
  await expect(page.getByText("You saved your code")).toBeVisible();
  await openPage(page, "My files");
  await expect(reminder).toHaveCount(0);

  await page.goto(`${BASE}/recover`);
  for (const [typed, reply] of [
    [skipped, page.getByText("The user ID or recovery code is wrong")],
    [code, page.getByRole("heading", { name: "Choose a new password" })],
  ] as const) {
    await page.getByLabel("User ID").fill("maya");
    await page.getByLabel("Recovery code").fill(typed);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(reply).toBeVisible();
  }
  await page.getByLabel("New password").fill("Eight-Green-boats-8");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Save your new recovery code" })).toBeFocused();
  // The page is closed here, so the old password still works.
  await logIn(page);
});

test("two accounts in one browser share a file", async ({ page }) => {
  test.setTimeout(40_000);
  await createAccount(page, "tom");
  await openNewAccount(page);
  await choose(page, "for-tom.txt", "hello tom");
  await row(page, "for-tom.txt").getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("User ID").fill("tom");
  await dialog.getByRole("button", { name: "Find" }).click();
  await dialog.getByRole("button", { name: /^Share/ }).click();
  await expect(dialog.getByRole("button", { name: /Remove/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await logOut(page);
  await logIn(page, "tom");
  await openPage(page, "Shared with me");
  expect(await download(page, "for-tom.txt")).toBe("hello tom");
});

test("a folder is uploaded, opened and still there after a reload", async ({ page }) => {
  test.setTimeout(40_000);
  await openNewAccount(page);
  await choose(page, "outside.txt", "outside");
  await expect(row(page, "outside.txt")).toBeVisible();
  mkdirSync("/tmp/demo-trip/day-one", { recursive: true });
  writeFileSync("/tmp/demo-trip/list.txt", "bread");
  writeFileSync("/tmp/demo-trip/day-one/map.txt", "north");
  await page.getByTestId("file-folder-input").setInputFiles("/tmp/demo-trip");
  await page.getByRole("dialog").getByRole("button", { name: /^Upload/ }).click();
  await expect(page.getByText("2 of 2 files", { exact: true })).toBeVisible();
  await logIn(page);
  await page.getByRole("button", { name: /demo-trip/ }).first().click();
  await expect(row(page, "list.txt")).toBeVisible();
  await expect(row(page, "outside.txt")).toHaveCount(0);
  await page.getByRole("button", { name: /day-one/ }).first().click();
  expect(await download(page, "map.txt")).toBe("north");
});

test("the admin sees the accounts and sample data, but no details and no files", async ({ page }) => {
  test.setTimeout(40_000);
  await createAccount(page, "tom");
  await logInAsAdmin(page);
  await openPage(page, "Activity warnings");
  await expect(page.getByText("The warnings in this demo are made-up samples")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Sample data");
  const warnings = page.getByRole("table", { name: "Open warnings" });
  await expect(warnings.getByRole("row")).toHaveCount(4);
  await warnings.getByRole("button", { name: "Review user nora" }).click();
  await expect(page.getByRole("dialog").getByText(/Shared a file, .* with lena/)).toHaveCount(38);
  await page.getByRole("button", { name: "Mark as handled" }).click();
  await expect(warnings.getByRole("row")).toHaveCount(3);
  await expect(page.getByRole("table", { name: "Closed warnings" }).getByText("nora")).toBeVisible();

  await openPage(page, "Users");
  const table = page.getByRole("table", { name: "Users" });
  await expect(table.getByText("Sample data")).toHaveCount(5);
  const tom = table.getByRole("row").filter({ hasText: /^tom/ });
  await expect(tom).toBeVisible();
  // Instead of the name, the email address and the phone number.
  expect((await tom.innerText()).split("Hidden in the online demo")).toHaveLength(4);
  await expect(tom).not.toContainText("Sample data");
  await expect(page.getByText(detailsOf("tom").email)).toHaveCount(0);
  await page.getByRole("button", { name: /^Disable.*tom$/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Disable/ }).click();
  await expect(page.getByRole("button", { name: /^Enable.*tom$/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My files" })).toHaveCount(0);
  await logOut(page);
  await typeLogin(page, "tom", PASSWORD);
  await expect(page.getByRole("alert")).toHaveText("Wrong user name or password.");
});

test("the demo admin cannot be changed, and can invite an admin", async ({ page }) => {
  test.setTimeout(40_000);
  await logInAsAdmin(page);
  await openPage(page, "Account");
  await expect(page.getByText("This account is the same for every visitor of the demo")).toHaveCount(5);
  await expect(page.locator("main input")).toHaveCount(0);
  await openPage(page, "Invites");
  await page.getByRole("button", { name: "Invite an admin" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=password]").fill(ADMIN.password);
  await dialog.getByRole("button", { name: /^(Create|Make)/ }).click();
  const invite = (await page.getByTestId("invite-code").textContent()) ?? "";
  await page.goto(`${BASE}/signup`);
  await page.getByRole("button", { name: "I have an invite code" }).click();
  await page.getByLabel("Invite code").fill(invite);
  await fillSignUp(page, "ada", PASSWORD);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await saveRecoveryCode(page);
  await typeLogin(page, "ada", PASSWORD);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await openPage(page, "Users");
  await page.getByRole("button", { name: "Disable admin", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Disable/ }).click();
  await expect(page.getByText("Your account is not allowed to do this.")).toBeVisible();
});

test("the login page does not show the admin login or any sample account", async ({ page }) => {
  for (const path of ["/", "/login", "/signup", "/recover"]) {
    await page.goto(BASE + path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const text = (await page.locator("body").innerText()).toLowerCase();
    for (const word of ["demo@cloud", "sample", "demo admin", "one click"]) expect(text, path).not.toContain(word);
  }
});

test("pages of the app need a login", async ({ page }) => {
  for (const path of ["files", "shared", "nodes", "account", "admin", "admin/users", "admin/audit"]) {
    await page.goto(`${BASE}/${path}`);
    await expect(page.getByRole("heading", { name: "Log in to your files" }), path).toBeVisible();
  }
});

test("a deleted account is gone, and its user ID stays taken", async ({ page }) => {
  test.setTimeout(40_000);
  await openNewAccount(page);
  await choose(page, "gone.txt", "soon gone");
  await expect(row(page, "gone.txt")).toBeVisible();
  await openPage(page, "Account");
  await page.getByRole("button", { name: "Delete my account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Your password").fill(PASSWORD);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: /^Delete/ }).click();
  await expect(page.getByText("Your account is deleted.")).toBeVisible();
  expect(await storedText(page)).not.toContain('"maya"');
  await page.goto(`${BASE}/signup`);
  await fillSignUp(page, "maya", PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("This user ID is taken. Choose another one.")).toBeVisible();
});

test("everything can be deleted at once", async ({ page }) => {
  test.setTimeout(40_000);
  await openNewAccount(page);
  await openPage(page, "Storage nodes");
  await page.getByRole("button", { name: "Delete all demo data" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Your files, locked/ })).toBeVisible();
  expect(await storedText(page)).not.toContain('"maya"');
  await start(page);
  await typeLogin(page, "maya", PASSWORD);
  await expect(page.getByRole("alert")).toHaveText("Wrong user name or password.");
});

test("a second tab says that the demo is already open", async ({ page, context }) => {
  const first = await context.newPage();
  await start(first);
  await expect(first.getByRole("heading", { name: "Log in to your files" })).toBeVisible();
  await start(page);
  await expect(page.getByRole("heading", { name: "The demo is open in another tab" })).toBeVisible();
  await first.close();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeVisible();
});

test("files up to 5 MB work, and larger ones are refused", async ({ page }) => {
  test.setTimeout(40_000);
  await openNewAccount(page);
  await expect(page.getByText("Up to 5.0 MB each.")).toBeVisible();
  const limit = 5 * 1024 * 1024;
  await choose(page, "too-large.bin", Buffer.alloc(limit + 1));
  await expect(page.getByText("The limit is 5.0 MB for each file.")).toBeVisible();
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
  await typeLogin(page, ADMIN.name, ADMIN.password);
  await expect(page.getByRole("heading", { level: 1, name: "Activity warnings" })).toBeVisible();
  await openPage(page, "Users");
  await expect(page).toHaveURL(`${BASE}/admin/users`);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Activity warnings" })).toBeVisible();
});

test("it works with the keyboard alone", async ({ page }) => {
  const { keyboard } = page;
  await createAccount(page, "maya");
  await start(page);
  await page.getByLabel("User ID").focus();
  await keyboard.type("maya");
  await keyboard.press("Tab");
  await keyboard.type(PASSWORD);
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "My files" })).toBeFocused();
  await page.getByRole("link", { name: "Storage nodes" }).focus();
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Storage nodes" })).toBeFocused();
  await node(page, 3).focus();
  await keyboard.press("Space");
  await expect(node(page, 3)).not.toBeChecked();
  for (let i = 0; i < 3; i += 1) await keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Look inside the nodes" })).toBeFocused();
  await keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByText("No files are stored.")).toBeVisible();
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
  maya: ["My files", "Shared with me", "Storage nodes", "Account"],
  admin: ["Overview", "Users", "Invites", "Activity warnings", "Audit log", "Settings", "Account"],
} as const;

for (const [size, viewport] of [["a phone", PHONE], ["a desktop", { width: 1280, height: 800 }]] as const) {
  for (const theme of ["dark", "light"]) {
    test(`every page fits ${size} and is accessible, ${theme}`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const check = async (what: string) => {
        const sizes = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
        expect(sizes[0], what).toBeLessThanOrEqual(sizes[1] ?? 0);
        await checkAccessibility(page, what);
      };
      await page.goto(`${BASE}/`);
      if (theme === "light") await page.getByRole("button", { name: "Use light mode" }).click();
      await expect(page.locator("footer").getByText(NOTE)).toBeVisible();
      await check("home");
      for (const path of ["login", "signup", "recover"]) {
        await page.goto(`${BASE}/${path}`);
        await expect(page.getByText(NOTE), path).toBeVisible();
        await check(path);
      }
      await page.goto(`${BASE}/signup`);
      await fillSignUp(page, "maya", PASSWORD);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByTestId("recovery-code")).toBeVisible();
      await check("recovery code");
      await skipRecoveryCode(page);
      await expect(page.getByText("Your account is ready. Log in to start.")).toBeVisible();
      for (const [name, pages] of Object.entries(PAGES)) {
        await logIn(page, name, name === "admin" ? ADMIN.password : PASSWORD);
        for (const title of pages) {
          await openPage(page, title);
          await check(title);
        }
      }
      await openPage(page, "Storage nodes");
      await page.getByRole("button", { name: "Look inside the nodes" }).click();
      await checkAccessibility(page, "inside the nodes");
    });
  }
}
