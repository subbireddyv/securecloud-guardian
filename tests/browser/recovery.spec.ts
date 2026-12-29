// The recovery code: skipping it, the reminder, a new code later, and pages that are closed too early.
import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  checkAccessibility,
  detailsOf,
  fillSignUp,
  readRecoveryCode,
  readState,
  saveRecoveryCode,
  saveState,
  SKIP_WARNING,
  skipRecoveryCode,
} from "./helpers";

test.describe.configure({ mode: "serial" });

const NAME = "olive";
const PASSWORD = "Lemon-trees-7-up";
const NEW_PASSWORD = "Quiet-harb0r-lamp";
// Not one of the accounts whose files other tests count.
const FRIEND = "olive-friend";
const FILE = "olive-notes.txt";

let olive: Page;
let skippedCode: string;
const sent: string[] = [];

const reminder = (page: Page) => page.getByRole("region", { name: "Reminder" });
const title = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

const openPage = async (page: Page, name: string) => {
  const opener = page.getByRole("button", { name: "Open the menu" });
  if (await opener.isVisible()) await opener.click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();
  await expect(title(page, name)).toBeVisible();
};

async function logIn(page: Page, name: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("User ID").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function loggedIn(page: Page, name: string, password: string, first = "My files"): Promise<void> {
  await logIn(page, name, password);
  await expect(title(page, first)).toBeVisible();
}

async function startSignUp(page: Page, name: string, invite?: string): Promise<void> {
  await page.goto("/signup");
  if (invite) await page.getByRole("button", { name: "I have an invite code" }).click();
  await fillSignUp(page, name, PASSWORD);
  if (invite) await page.getByLabel("Invite code").fill(invite);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(title(page, "Save your recovery code")).toBeFocused();
}

/** On the Account page, up to the window that shows the new code. */
async function askForNewCode(page: Page, password: string): Promise<void> {
  await page.getByRole("button", { name: "Create a new code" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a new recovery code?" });
  await dialog.getByLabel("Current password").fill(password);
  await dialog.getByRole("button", { name: "Continue" }).click();
}

async function sendCode(page: Page, name: string, code: string): Promise<void> {
  await page.goto("/recover");
  await page.getByLabel("User ID").fill(name);
  await page.getByLabel("Recovery code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
}

const codeWorks = async (page: Page, name: string, code: string) => {
  await sendCode(page, name, code);
  await expect(title(page, "Choose a new password")).toBeVisible();
};

const codeIsRefused = async (page: Page, name: string, code: string) => {
  await sendCode(page, name, code);
  await expect(page.getByRole("alert")).toContainText("The user ID or recovery code is wrong");
};

const newPage = async (browser: Browser) => (await browser.newContext()).newPage();

test.beforeAll(async ({ browser }) => {
  olive = await newPage(browser);
  olive.on("request", (request) => sent.push(request.url() + (request.postData() ?? "")));
});

test("the code can be skipped with the keyboard, after one warning", async () => {
  await startSignUp(olive, NAME);
  await expect(olive.getByText("only for a forgotten password")).toBeVisible();
  skippedCode = await readRecoveryCode(olive);
  for (const name of ["Download", "Copy", "I saved it", "Skip for now"]) {
    await olive.keyboard.press("Tab");
    await expect(olive.getByRole("button", { name })).toBeFocused();
  }
  await olive.keyboard.press("Enter");
  const dialog = olive.getByRole("dialog", { name: "Continue without a recovery code?" });
  await expect(dialog.getByText(SKIP_WARNING, { exact: true })).toBeVisible();
  await olive.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(olive.getByRole("button", { name: "Skip for now" })).toBeFocused();
  // Up to here the server has not made the account.
  expect(sent.filter((request) => /signup\/(finish|activate)/.test(request))).toEqual([]);
  await olive.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Continue without it" });
  for (let i = 0; i < 4 && !(await confirm.evaluate((button) => button === document.activeElement)); i += 1) {
    await olive.keyboard.press("Tab");
  }
  await expect(confirm).toBeFocused();
  await olive.keyboard.press("Enter");
  await expect(olive.getByText("Your account is ready.")).toBeVisible();
});

test("the reminder can be closed, and comes back at the next login", async () => {
  await loggedIn(olive, NAME, PASSWORD);
  await expect(reminder(olive)).toBeVisible();
  await reminder(olive).getByRole("button", { name: "Not now" }).click();
  await expect(reminder(olive)).toHaveCount(0);
  await expect(title(olive, "My files")).toBeFocused();
  await openPage(olive, "Shared with me");
  await openPage(olive, "My files");
  await expect(reminder(olive)).toHaveCount(0);
  await olive.getByRole("complementary").getByRole("button", { name: "Log out" }).click();
  await loggedIn(olive, NAME, PASSWORD);
  await reminder(olive).getByRole("link", { name: "Create one on the Account page" }).click();
  await expect(title(olive, "Account")).toBeVisible();
  await expect(olive.getByText("You skipped it")).toBeVisible();
});

test("a new code needs the password, and changes nothing until it is saved", async ({ page }) => {
  await askForNewCode(olive, "wrong");
  const dialog = olive.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("The password is wrong.");
  await dialog.getByLabel("Current password").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Continue" }).click();
  const cancelled = await readRecoveryCode(olive);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(olive.getByText("You skipped it")).toBeVisible();
  await codeIsRefused(page, NAME, cancelled);
  await codeWorks(page, NAME, skippedCode);
});

test("a page that is closed at the first code leaves no account behind", async ({ browser }) => {
  for (const isLast of [false, true]) {
    const page = await newPage(browser);
    await startSignUp(page, FRIEND);
    if (isLast) {
      await saveRecoveryCode(page);
      await expect(page.getByText("Your account is ready.")).toBeVisible();
      await loggedIn(page, FRIEND, PASSWORD);
      await expect(reminder(page)).toHaveCount(0);
    }
    await page.context().close();
  }
});

test("a new code replaces the old one, and keeps the files, shares and password", async ({ page }) => {
  await openPage(olive, "My files");
  await olive.getByTestId("file-input").setInputFiles({
    name: FILE, mimeType: "text/plain", buffer: Buffer.from("written by olive"),
  });
  const share = olive.getByRole("button", { name: `Share ${FILE}` });
  await share.click();
  const sharing = olive.getByRole("dialog");
  await sharing.getByLabel("User ID").fill(FRIEND);
  await sharing.getByRole("button", { name: "Find" }).click();
  await sharing.getByRole("button", { name: /^Share/ }).click();
  await expect(sharing.getByRole("button", { name: /Remove/ })).toBeVisible();
  await olive.keyboard.press("Escape");

  await openPage(olive, "Account");
  await askForNewCode(olive, PASSWORD);
  const code = await saveRecoveryCode(olive);
  await expect(olive.getByText("Your new recovery code is saved. Older codes no longer work.")).toBeVisible();
  await expect(olive.getByText("You saved your code")).toBeVisible();
  // The same session goes on, without the reminder.
  await openPage(olive, "My files");
  await expect(share).toBeVisible();
  await expect(reminder(olive)).toHaveCount(0);

  await codeIsRefused(page, NAME, skippedCode);
  await loggedIn(page, detailsOf(NAME).email, PASSWORD);
  await expect(reminder(page)).toHaveCount(0);
  await page.getByRole("button", { name: `Share ${FILE}` }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: `Remove ${FRIEND}` })).toBeVisible();
  await loggedIn(page, FRIEND, PASSWORD);
  await openPage(page, "Shared with me");
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: `Download ${FILE}` }).click();
  expect(readFileSync(await (await saved).path(), "utf8")).toBe("written by olive");
  saveState({ skippedCode, accountPageCode: code, accountPagePassword: PASSWORD });

  // Neither the codes nor the groups without dashes left the browser.
  expect(sent.some((request) => request.includes("/api/account/recovery-code/finish"))).toBe(true);
  for (const secret of [skippedCode, code]) {
    const plain = secret.replaceAll("-", "");
    expect(sent.filter((request) => request.includes(secret) || request.includes(plain))).toEqual([]);
  }
});

test("a page that is closed during the recovery leaves the old password and code", async ({ browser }) => {
  const code = readState()["accountPageCode"] ?? "";
  const page = await newPage(browser);
  await codeWorks(page, NAME, code);
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(title(page, "Save your new recovery code")).toBeFocused();
  await expect(page.getByRole("button", { name: "Skip for now" })).toHaveCount(0);
  const unsaved = await readRecoveryCode(page);
  await page.context().close();

  const later = await newPage(browser);
  await logIn(later, NAME, NEW_PASSWORD);
  await expect(later.getByRole("alert")).toHaveText("Wrong user name or password.");
  await loggedIn(later, NAME, PASSWORD);
  await codeIsRefused(later, NAME, unsaved);
  await codeWorks(later, NAME, code);
  await later.context().close();
});

test("a page that is closed at the new code keeps the old code", async ({ browser }) => {
  const page = await newPage(browser);
  await loggedIn(page, NAME, PASSWORD);
  await openPage(page, "Account");
  await askForNewCode(page, PASSWORD);
  const unsaved = await readRecoveryCode(page);
  await page.context().close();
  const later = await newPage(browser);
  await codeIsRefused(later, NAME, unsaved);
  await codeWorks(later, NAME, readState()["accountPageCode"] ?? "");
  await later.context().close();
});

test("an admin account works the same way", async ({ page }) => {
  await loggedIn(page, "test-admin", readState()["adminPassword"] ?? "", "Overview");
  await expect(reminder(page)).toHaveCount(0);
  await openPage(page, "Invites");
  await expect(page.getByText("The code expires, the account does not.").first()).toBeVisible();
  await page.getByRole("button", { name: "Invite an admin" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite an admin?" });
  await dialog.getByLabel("Your password", { exact: true }).fill(readState()["adminPassword"] ?? "");
  await dialog.getByRole("button", { name: "Create the admin code" }).click();
  const invite = (await page.getByTestId("invite-code").textContent()) ?? "";

  await startSignUp(page, "olive-admin", invite);
  const skipped = await skipRecoveryCode(page);
  await expect(page.getByText("Your account is ready.")).toBeVisible();
  await loggedIn(page, "olive-admin", PASSWORD, "Overview");
  await reminder(page).getByRole("link", { name: "Create one on the Account page" }).click();
  await expect(page.getByText("You skipped it")).toBeVisible();
  await askForNewCode(page, PASSWORD);
  const code = await saveRecoveryCode(page);
  await expect(page.getByText("You saved your code")).toBeVisible();
  await openPage(page, "Overview");
  await expect(reminder(page)).toHaveCount(0);
  await codeIsRefused(page, "olive-admin", skipped);
  await codeWorks(page, "olive-admin", code);
  saveState({ adminPageCode: code });
});

for (const [size, width] of [["a phone", 320], ["a desktop", 1280]] as const) {
  for (const theme of ["dark", "light"]) {
    test(`every step of the code fits ${size} and is accessible, ${theme}`, async ({ page }) => {
      test.setTimeout(60_000);
      if (theme === "light") await page.addInitScript(() => localStorage.setItem("theme", "light"));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 640 });
      const check = async (what: string) => {
        const wide = await page.evaluate(() => {
          const boxes = [document.documentElement, ...document.querySelectorAll("dialog")];
          return boxes.some((box) => box.scrollWidth > box.clientWidth);
        });
        expect(wide, what).toBe(false);
        await checkAccessibility(page, what);
      };
      const name = `code-${theme}-${String(width)}`;
      await startSignUp(page, name);
      await check("first code");
      await page.getByRole("button", { name: "Skip for now" }).click();
      await check("warning");
      await page.keyboard.press("Escape");
      await skipRecoveryCode(page);
      await expect(page.getByText("Your account is ready.")).toBeVisible();
      await loggedIn(page, name, PASSWORD);
      await expect(reminder(page)).toBeVisible();
      await check("reminder");
      await openPage(page, "Account");
      await check("Account page after skipping");
      await page.getByRole("button", { name: "Create a new code" }).click();
      await check("question for the password");
      await page.keyboard.press("Escape");
      await askForNewCode(page, PASSWORD);
      await expect(page.getByTestId("recovery-code")).toBeVisible();
      await check("new code");
      const code = await saveRecoveryCode(page);
      await expect(page.getByText("You saved your code")).toBeVisible();
      await check("Account page after saving");
      await codeWorks(page, name, code);
      await page.getByLabel("New password").fill(NEW_PASSWORD);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByTestId("recovery-code")).toBeVisible();
      await check("code after a recovery");
      await saveRecoveryCode(page);
      await expect(page.getByText("Your new password is saved.")).toBeVisible();
    });
  }
}
