// The whole story in the browser, using only the pages.
import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { fillSignUp, readState, saveState } from "./helpers";

test.describe.configure({ mode: "serial" });

const CARLA = { name: "carla", password: "Tr4velling-far-away" };
const DAN = { name: "dan", password: "9-Green-Lanterns" };
const NEW_PASSWORD = "S1lver-Mountains!";
const LATER_PASSWORD = "Quiet-R1vers-flow";
const OLD_STYLE = { name: "erin", password: "simple" };
const FILE = "carlas-plan-for-june.txt";
const UNKNOWN_NAME = "my-real-password-77";

let carla: Page;
let dan: Page;
let admin: Page;
let carlaCode: string;
let invite: string;
const violations: string[] = [];

async function openBrowser(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.exposeFunction("reportViolation", (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (window as unknown as { reportViolation: (text: string) => void }).reportViolation(
        `${event.effectiveDirective} ${event.blockedURI}`,
      );
    });
  });
  await page.goto("/");
  return page;
}

test.beforeAll(async ({ browser }) => {
  [carla, dan, admin] = [await openBrowser(browser), await openBrowser(browser), await openBrowser(browser)];
});

test.afterAll(() => {
  expect(violations).toEqual([]);
});

const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

const password = (page: Page, label = "Password") => page.getByLabel(label, { exact: true });

/** The menu with the user's pages. It is a complementary region on a wide screen. */
const menu = (page: Page) => page.getByRole("complementary");

const openPage = (page: Page, title: string) =>
  menu(page).getByRole("link", { name: title, exact: true }).click();

async function fillLogin(page: Page, name: string, secret: string): Promise<void> {
  await page.getByLabel("User ID").fill(name);
  await password(page).fill(secret);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function logIn(page: Page, name: string, secret: string, title = "My files"): Promise<void> {
  await page.goto("/login");
  await fillLogin(page, name, secret);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

/** Reads the code from the page, saves it like a person would, and types the asked groups. */
async function keepRecoveryCode(page: Page, finish: string): Promise<string> {
  await expect(page.getByRole("heading", { name: "Save your recovery code" })).toBeFocused();
  await expect(page.getByText("Nobody can restore this code.")).toBeVisible();
  const groups = await page.getByTestId("recovery-code").locator("span").allTextContents();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  const saved = await waiting;
  expect(saved.suggestedFilename()).toMatch(/^recovery-code-[a-z]+\.txt$/);
  expect(readFileSync(await saved.path(), "utf8")).toContain(`Recovery code: ${groups.join("-")}`);
  await page.getByRole("button", { name: "I saved the code" }).click();
  // The code is no longer on the page.
  expect(await page.locator("body").textContent()).not.toContain(groups[0]);

  const fields = page.getByLabel(/^Group \d+$/);
  await expect(fields).toHaveCount(3);
  for (const field of await fields.all()) await field.fill("AAAA");
  await page.getByRole("button", { name: finish }).click();
  await expect(page.getByRole("alert")).toContainText("do not match the recovery code");
  for (const label of await page.locator("label", { hasText: /^Group/ }).allTextContents()) {
    await page.getByLabel(label, { exact: true }).fill(groups[Number(label.slice(6)) - 1] ?? "");
  }
  await page.getByRole("button", { name: finish }).click();
  return groups.join("-");
}

test("sign-up shows the rules, and the recovery code once", async () => {
  await carla.getByRole("link", { name: "Create an account" }).click();
  await fillSignUp(carla, "Carla", "");
  const rules = carla.getByRole("list", { name: "Rules for the password" }).getByRole("listitem");
  await expect(rules).toHaveCount(7);
  const states = async () =>
    (await rules.allTextContents()).map((text) => (text.endsWith(": done") ? "x" : "-")).join("");
  // Length, upper, lower, number, special, common, user ID.
  for (const [typed, expected] of [
    ["", "-------"],
    ["tr4", "--xx-xx"],
    ["tr4velling-far", "x-xxxxx"],
    ["TR4VELLING-FAR", "xx-xxxx"],
    ["Travelling-far", "xxx-xxx"],
    ["Tr4vellingsfar", "xxxx-xx"],
    ["Tr4vel-far", "-xxxxxx"],
    ["Password123!", "xxxxx-x"],
    ["Hey-Carla-is-7", "xxxxxx-"],
  ] as const) {
    await password(carla).fill(typed);
    expect(await states(), typed).toBe(expected);
    await carla.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(carla.getByRole("heading", { name: "Create an account" })).toBeVisible();
  }
  await expect(password(carla)).toHaveAccessibleDescription(/does not meet every rule/);
  await expect(password(carla)).toBeFocused();

  await expect(password(carla)).toHaveAttribute("type", "password");
  await carla.getByRole("button", { name: "Show password" }).click();
  await expect(password(carla)).toHaveAttribute("type", "text");
  await carla.getByRole("button", { name: "Hide password" }).click();
  await expect(password(carla)).toHaveAttribute("type", "password");

  const sent: string[] = [];
  carla.on("request", (request) => sent.push(request.postData() ?? ""));
  await password(carla).fill(CARLA.password);
  expect(await states()).toBe("xxxxxxx");
  const repeated = password(carla, "Re-enter password");
  await repeated.fill(`${CARLA.password}x`);
  await carla.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(repeated).toHaveAccessibleDescription("The two passwords are not the same.");
  await repeated.fill(CARLA.password);
  await carla.getByRole("button", { name: "Continue", exact: true }).click();
  carlaCode = await keepRecoveryCode(carla, "Create the account");
  await expect(carla.getByText("Your account is ready.")).toBeVisible();
  // Neither the password nor the result of the check is sent.
  const body = sent.join("\n");
  expect(body).toContain("registrationRecord");
  for (const secret of [CARLA.password, carlaCode, "special", "rule"]) expect(body).not.toContain(secret);
});

test("a taken name is refused with a clear message", async () => {
  await dan.goto("/signup");
  await fillSignUp(dan, DAN.name, DAN.password);
  await dan.getByLabel("User ID").fill(CARLA.name);
  await dan.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(dan.getByLabel("User ID")).toHaveAccessibleDescription(/This user ID is taken\./);
  await expect(dan.getByRole("alert")).toContainText("Some fields need a change.");
  await dan.getByLabel("User ID").fill(DAN.name);
  await dan.getByRole("button", { name: "Continue", exact: true }).click();
  await keepRecoveryCode(dan, "Create the account");
  await fillLogin(dan, DAN.name, DAN.password);
  await expect(dan.getByRole("heading", { name: "My files" })).toBeVisible();
});

test("two people cannot get the same name at the same moment", async ({ browser }) => {
  const pages = [await openBrowser(browser), await openBrowser(browser)];
  // Both have asked the server if the name is free before either of them takes it.
  let waiting = 0;
  let release = () => {};
  const bothReady = new Promise<void>((resolve) => (release = resolve));
  for (const page of pages) {
    await page.route("**/api/signup/finish", async (route) => {
      waiting += 1;
      if (waiting === 2) release();
      await bothReady;
      await route.continue();
    });
    await page.goto("/signup");
    await fillSignUp(page, "grace", DAN.password);
  }
  await Promise.all(
    pages.map((page) => page.getByRole("button", { name: "Continue", exact: true }).click()),
  );
  const outcome = async (page: Page) => {
    const code = page.getByRole("heading", { name: "Save your recovery code" });
    const taken = page.getByText("This user ID is taken.");
    await expect(code.or(taken)).toBeVisible();
    return (await taken.isVisible()) ? "taken" : "accepted";
  };
  expect((await Promise.all(pages.map(outcome))).sort()).toEqual(["accepted", "taken"]);
  for (const page of pages) await page.context().close();
});

test("a wrong login says the same for a wrong name and a wrong password", async () => {
  for (const [name, secret] of [
    [CARLA.name, "wrong"],
    [UNKNOWN_NAME, CARLA.password],
  ] as const) {
    await fillLogin(carla, name, secret);
    await expect(carla.getByRole("alert")).toHaveText("Wrong user name or password.");
    await expect(carla.getByRole("button", { name: "Log in" })).toBeEnabled();
  }
  await expect(carla.getByRole("list", { name: "Rules for the password" })).toHaveCount(0);
});

test("upload, find the person, compare the key and share", async () => {
  await fillLogin(carla, " CARLA ", CARLA.password);
  await expect(carla.getByRole("heading", { name: "My files" })).toBeVisible();
  await carla.getByTestId("file-input").setInputFiles({
    name: FILE,
    mimeType: "text/plain",
    buffer: Buffer.from("the plan"),
  });
  await expect(row(carla, FILE)).toContainText("Only you");
  await row(carla, FILE).getByRole("button", { name: "Share" }).click();
  const dialog = carla.getByRole("dialog", { name: `Share ${FILE}` });
  const find = async (name: string) => {
    await dialog.getByLabel("Exact user ID").fill(name);
    await dialog.getByRole("button", { name: "Find" }).click();
  };
  // Part of a name finds nobody, and the page never offers a list.
  for (const name of ["da", "da*", "test-admin"]) {
    await find(name);
    await expect(dialog.getByRole("alert")).toContainText("Nobody has exactly this user ID.");
  }
  await find(CARLA.name);
  await expect(dialog.getByRole("alert")).toContainText("your own user ID");

  await find(DAN.name);
  const key = dialog.getByRole("region", { name: "Key of dan" });
  await expect(key).toContainText("Not checked");
  const shown = await key.locator("code").textContent();
  await openPage(dan, "Account");
  await expect(dan.getByRole("region", { name: "Your fingerprint" }).locator("code")).toHaveText(shown ?? "");
  const pattern = (page: Page) => page.locator(".fingerprint path").getAttribute("d");
  expect(await pattern(carla)).toBe(await pattern(dan));

  await dialog.getByRole("button", { name: "Share with dan" }).click();
  await expect(dialog.getByRole("status")).toContainText("Shared with dan.");
  await expect(dialog.getByRole("list", { name: "Who has access" })).toContainText("danCan download");
  await find(DAN.name);
  await expect(key).toContainText("Not checked");
  await key.getByRole("button", { name: "The fingerprint matches" }).click();
  await expect(key.getByText("Checked", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Already shared" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(row(carla, FILE)).toContainText("You, dan");
});

test("the other person downloads the file", async () => {
  await dan.reload();
  await fillLogin(dan, DAN.name, DAN.password);
  await openPage(dan, "My files");
  await expect(row(dan, FILE)).toHaveCount(0);
  await openPage(dan, "Shared with me");
  const shared = row(dan, FILE);
  await expect(shared).toContainText("From carla");
  await expect(shared).toContainText("Not checked");
  await expect(shared.getByRole("button", { name: /Share|Delete/ })).toHaveCount(0);
  const waiting = dan.waitForEvent("download");
  await shared.getByRole("button", { name: "Download" }).click();
  expect(readFileSync(await (await waiting).path(), "utf8")).toBe("the plan");
  await shared.getByRole("button", { name: /Not checked/ }).click();
  await dan.getByRole("dialog").getByRole("button", { name: "The fingerprint matches" }).click();
  await dan.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(shared.getByText("Checked", { exact: true })).toBeVisible();
});

test("a changed key stops the sharing until it is confirmed", async () => {
  await carla.getByTestId("file-input").setInputFiles({
    name: "second.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("second"),
  });
  // A dishonest server answers with the key of somebody else.
  const { publicKey } = await carla.evaluate(async () => (await fetch("/api/receivers/alice")).json());
  await carla.route("**/api/receivers/dan", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), publicKey } });
  });
  await row(carla, "second.txt").getByRole("button", { name: "Share" }).click();
  const dialog = carla.getByRole("dialog");
  await dialog.getByLabel("Exact user ID").fill(DAN.name);
  await dialog.getByRole("button", { name: "Find" }).click();
  await expect(dialog).toContainText("The key of dan has changed.");
  await expect(dialog.getByText("Key changed", { exact: true })).toBeVisible();
  await expect(dialog.locator(".fingerprint")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "Sharing is stopped" })).toBeDisabled();
  await dialog.getByRole("button", { name: "The new fingerprint matches" }).click();
  await expect(dialog.getByRole("button", { name: "Share with dan" })).toBeEnabled();

  // With the real key again, the same warning comes, because this one is now the stranger.
  await carla.unroute("**/api/receivers/dan");
  await dialog.getByRole("button", { name: "Find" }).click();
  await expect(dialog.getByRole("button", { name: "Sharing is stopped" })).toBeDisabled();
  await dialog.getByRole("button", { name: "The new fingerprint matches" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
});

test("the owner removes the access", async () => {
  await row(carla, FILE).getByRole("button", { name: "Share" }).click();
  const dialog = carla.getByRole("dialog");
  await dialog.getByRole("button", { name: "Remove dan" }).click();
  await expect(dialog.getByRole("status")).toContainText("dan can no longer download this file.");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(row(carla, FILE)).toContainText("Only you");
  // Dan's page still shows the old list, but the server refuses the download.
  await row(dan, FILE).getByRole("button", { name: "Download" }).click();
  await expect(row(dan, FILE).getByRole("alert")).toContainText("your access was removed");
});

/** After a logout, nothing of the files may be left, not even behind the Back button. */
async function expectNothingLeft(page: Page): Promise<void> {
  for (let step = 0; step < 3; step += 1) {
    expect(await page.locator("body").innerHTML()).not.toContain(FILE);
    await expect(page.getByRole("complementary")).toHaveCount(0);
    await page.goBack();
  }
  await page.goto("/files");
  await expect(page.getByRole("heading", { name: "Log in to your files" })).toBeVisible();
}

test("logout from both menus, and Back shows nothing", async () => {
  await openPage(carla, "Account");
  await openPage(carla, "My files");
  await expect(row(carla, FILE)).toBeVisible();
  await menu(carla).getByRole("button", { name: "Log out" }).click();
  await expect(carla.getByText("You are logged out.")).toBeVisible();
  expect(new URL(carla.url()).pathname).toBe("/login");
  expect((await carla.request.get("/api/files")).status()).toBe(401);
  await expectNothingLeft(carla);

  await logIn(carla, CARLA.name, CARLA.password);
  await openPage(carla, "Storage nodes");
  await carla.getByRole("button", { name: "Account menu" }).click();
  await carla.locator("#account-menu").getByRole("button", { name: "Log out" }).click();
  await expect(carla.getByText("You are logged out.")).toBeVisible();
  await expectNothingLeft(carla);
});

test("logout on a phone", async () => {
  await carla.setViewportSize({ width: 390, height: 844 });
  await logIn(carla, CARLA.name, CARLA.password);
  await carla.getByRole("button", { name: "Open the menu" }).click();
  await carla.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Log out" }).click();
  await expect(carla.getByText("You are logged out.")).toBeVisible();
  await logIn(carla, CARLA.name, CARLA.password);
  await carla.getByRole("button", { name: "Account menu" }).click();
  await carla.locator("#account-menu").getByRole("button", { name: "Log out" }).click();
  await expect(carla.getByText("You are logged out.")).toBeVisible();
  await carla.setViewportSize({ width: 1280, height: 720 });
});

test("logout stops a running upload and a running download", async () => {
  await logIn(carla, CARLA.name, CARLA.password);
  await carla.route("**/chunks/*", () => {
    // Never answered, so both are still running at the logout.
  });
  await carla.getByTestId("file-input").setInputFiles({
    name: "unfinished.bin",
    mimeType: "",
    buffer: Buffer.alloc(1000),
  });
  await expect(carla.getByRole("region", { name: "Uploads" })).toContainText("Locked in this browser1 of 1");
  await row(carla, FILE).getByRole("button", { name: "Download" }).click();
  await expect(row(carla, FILE)).toContainText("0 of 1 parts unlocked");
  const stopped: string[] = [];
  carla.on("requestfailed", (request) => stopped.push(request.method()));
  await menu(carla).getByRole("button", { name: "Log out" }).click();
  await expect(carla.getByText("You are logged out.")).toBeVisible();
  await expect.poll(() => stopped.sort()).toEqual(["GET", "PUT"]);
  await carla.unroute("**/chunks/*");
  await logIn(carla, CARLA.name, CARLA.password);
  await expect(row(carla, "unfinished.bin")).toHaveCount(0);
  const { usedBytes } = await carla.evaluate(async () => (await fetch("/api/account")).json());
  expect(usedBytes).toBe("the plan".length + "second".length + 2 * 16);
});

test("a logout in one tab also ends the other tab", async () => {
  const second = await carla.context().newPage();
  await logIn(second, CARLA.name, CARLA.password);
  await expect(row(second, FILE)).toBeVisible();
  await menu(carla).getByRole("button", { name: "Log out" }).click();
  await expect(second.getByText("Your login has ended.")).toBeVisible();
  expect(await second.locator("body").innerHTML()).not.toContain(FILE);
  await second.close();
});

test("an expired session closes the page without a click", async ({ browser }) => {
  const page = await openBrowser(browser);
  await page.clock.install();
  await logIn(page, CARLA.name, CARLA.password);
  await expect(row(page, FILE)).toBeVisible();
  await page.clock.fastForward("08:00:30");
  await expect(page.getByText("Your login has ended.")).toBeVisible();
  expect(await page.locator("body").innerHTML()).not.toContain(FILE);
  await page.context().close();
});

test("the recovery code replaces a forgotten password", async () => {
  await carla.goto("/login");
  await carla.getByRole("link", { name: "Forgot your password?" }).click();
  const send = async (code: string) => {
    await carla.getByLabel("User ID").fill(CARLA.name);
    await carla.getByLabel("Recovery code").fill(code);
    await carla.getByRole("button", { name: "Continue" }).click();
  };
  await send(carlaCode.slice(0, -6));
  await expect(carla.getByRole("alert")).toContainText("missing, extra or invalid characters");
  await send(carlaCode.toLowerCase());
  await expect(carla.getByRole("heading", { name: "Choose a new password" })).toBeFocused();
  await password(carla, "New password").fill("Carla-is-n0t-ok");
  await carla.getByRole("button", { name: "Continue" }).click();
  await expect(carla.getByRole("alert")).toContainText("does not meet every rule");
  await password(carla, "New password").fill(NEW_PASSWORD);
  await carla.getByRole("button", { name: "Continue" }).click();
  const newCode = await keepRecoveryCode(carla, "Save the new password");
  expect(newCode).not.toBe(carlaCode);
  await expect(carla.getByText("Your new password is saved.")).toBeVisible();
  await fillLogin(carla, CARLA.name, CARLA.password);
  await expect(carla.getByRole("alert")).toHaveText("Wrong user name or password.");
  await fillLogin(carla, CARLA.name, NEW_PASSWORD);
  await expect(row(carla, FILE)).toBeVisible();

  await carla.goto("/recover");
  await send(carlaCode);
  await expect(carla.getByRole("alert")).toContainText("The user ID or recovery code is wrong");
  saveState({ storyOldCode: carlaCode, storyNewCode: newCode });
});

test("the password can be changed on the Account page", async () => {
  await logIn(carla, CARLA.name, NEW_PASSWORD);
  await openPage(carla, "Account");
  const change = carla.getByRole("button", { name: "Change the password" });
  await password(carla, "Current password").fill("wrong");
  await password(carla, "New password").fill("Short-1");
  await change.click();
  await expect(carla.getByRole("alert")).toContainText("does not meet every rule");
  await password(carla, "New password").fill(LATER_PASSWORD);
  await change.click();
  await expect(carla.getByRole("alert")).toContainText("The current password is wrong.");
  await password(carla, "Current password").fill(NEW_PASSWORD);
  await change.click();
  await expect(carla.getByText("Your password is changed.")).toBeVisible();
  await openPage(carla, "My files");
  await expect(row(carla, FILE)).toBeVisible();
  await menu(carla).getByRole("button", { name: "Log out" }).click();
  await fillLogin(carla, CARLA.name, NEW_PASSWORD);
  await expect(carla.getByRole("alert")).toHaveText("Wrong user name or password.");
  await fillLogin(carla, CARLA.name, LATER_PASSWORD);
  await expect(row(carla, FILE)).toBeVisible();
});

test("an account with an older, weak password still logs in", async ({ browser }) => {
  // The rule is only in the page. The client itself can still make such an account.
  const { openPage: openClient, signUp } = await import("./helpers");
  const page = await openClient(browser);
  await signUp(page, undefined, OLD_STYLE.name, OLD_STYLE.password);
  await logIn(page, OLD_STYLE.name, OLD_STYLE.password);
  await page.context().close();
});

test("an admin sees only admin pages, and a user sees none", async () => {
  await logIn(admin, "test-admin", readState()["adminPassword"] ?? "", "Overview");
  await expect(menu(admin).getByRole("navigation").getByRole("link")).toHaveText([
    "Overview", "Users", "Invites", "Storage nodes", "Activity warnings", "Audit log", "Settings", "Account",
  ]);
  const visit = (page: Page, path: string) =>
    page.evaluate((target) => {
      history.pushState(null, "", target);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  for (const path of ["/files", "/shared"]) {
    await visit(admin, path);
    await expect(admin.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  }
  for (const path of ["/admin", "/admin/users", "/admin/invites", "/admin/warnings", "/admin/audit", "/admin/settings"]) {
    await visit(carla, path);
    await expect(carla.getByRole("heading", { level: 1, name: "My files" })).toBeVisible();
  }
  // The server refuses too, whatever the page does.
  const status = (page: Page, path: string) => page.evaluate(async (p) => (await fetch(p)).status, path);
  for (const path of ["/api/overview", "/api/users", "/api/invites", "/api/warnings", "/api/audit", "/api/settings"]) {
    expect(await status(carla, path), path).toBe(403);
    expect(await status(admin, path), path).toBe(200);
  }
  for (const path of ["/api/files", "/api/known-keys", "/api/receivers/carla"]) {
    expect(await status(admin, path), path).toBe(403);
  }
});

test("an admin disables and enables a user", async () => {
  await openPage(admin, "Users");
  const carlasRow = admin.getByRole("row").filter({ hasText: "carla" });
  await expect(admin.getByRole("button", { name: "Disable test-admin" })).toHaveCount(0);
  await carlasRow.getByRole("button", { name: "Disable carla" }).click();
  const dialog = admin.getByRole("dialog", { name: "Disable carla?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(carlasRow).toContainText("Active");
  await carlasRow.getByRole("button", { name: "Disable carla" }).click();
  await dialog.getByRole("button", { name: "Disable" }).click();
  await expect(admin.getByText("carla is disabled.")).toBeVisible();
  await expect(carlasRow).toContainText("Disabled");
  // Carla's next step ends her session.
  await carla.getByTestId("file-input").setInputFiles({ name: "x.txt", mimeType: "", buffer: Buffer.from("x") });
  await expect(carla.getByText("Your login has ended.")).toBeVisible();
  await fillLogin(carla, CARLA.name, LATER_PASSWORD);
  await expect(carla.getByRole("alert")).toHaveText("Wrong user name or password.");
  await carlasRow.getByRole("button", { name: "Enable carla" }).click();
  await expect(admin.getByText("carla is enabled.")).toBeVisible();
  await fillLogin(carla, CARLA.name, LATER_PASSWORD);
  await expect(row(carla, FILE)).toBeVisible();
});

test("an admin sets a space limit for one user", async () => {
  await admin.getByRole("button", { name: "Set limit for carla" }).click();
  const dialog = admin.getByRole("dialog", { name: "Space for carla" });
  await dialog.getByLabel("A limit only for this user").check();
  await dialog.getByLabel("Limit in GB").fill("0");
  await dialog.getByRole("button", { name: "Save the limit" }).click();
  await expect(admin.getByRole("row").filter({ hasText: "carla" })).toContainText("Own limit");
  await carla.getByTestId("file-input").setInputFiles({ name: "y.txt", mimeType: "", buffer: Buffer.from("y") });
  await expect(carla.getByText("There is no space left in your storage.")).toBeVisible();
  await admin.getByRole("button", { name: "Set limit for carla" }).click();
  await dialog.getByLabel("The normal limit from the settings").check();
  await dialog.getByRole("button", { name: "Save the limit" }).click();
  await expect(admin.getByRole("row").filter({ hasText: "carla" })).not.toContainText("Own limit");
});

test("invite-only mode", async ({ browser }) => {
  const setMode = async (name: string) => {
    await openPage(admin, "Settings");
    await admin.getByLabel(name).check();
    await admin.getByRole("button", { name: "Save the settings" }).click();
    await expect(admin.getByText("The settings are saved.")).toBeVisible();
  };
  await setMode("Invite only");
  await openPage(admin, "Invites");
  await admin.getByRole("button", { name: "Create an invite" }).click();
  invite = (await admin.getByTestId("invite-code").textContent()) ?? "";
  await admin.getByRole("button", { name: "Hide the code" }).click();
  expect(await admin.locator("body").textContent()).not.toContain(invite);

  const page = await openBrowser(browser);
  await page.goto("/signup");
  await expect(page.getByText("Sign-up is by invite only.")).toBeVisible();
  await fillSignUp(page, "frank", DAN.password);
  for (const [code, message] of [
    ["too-short", "not a complete invite code"],
    ["x".repeat(43), "This invite code is wrong"],
  ] as const) {
    await page.getByLabel("Invite code").fill(code);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByLabel("Invite code")).toHaveAccessibleDescription(new RegExp(message));
  }
  await page.getByLabel("Invite code").fill(invite);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await keepRecoveryCode(page, "Create the account");
  await fillLogin(page, "frank", DAN.password);
  await expect(page.getByRole("heading", { name: "My files" })).toBeVisible();
  await page.context().close();

  await openPage(admin, "Overview");
  await openPage(admin, "Invites");
  await expect(admin.getByRole("row").filter({ hasText: "Used by frank" })).toHaveCount(1);
  await setMode("Open sign-up");
});

test("the audit log tells the story without secrets", async () => {
  await openPage(admin, "Audit log");
  const older = admin.getByRole("button", { name: "Show older entries" });
  for (let i = 0; i < 5 && (await older.isVisible()); i += 1) {
    const rows = await admin.getByRole("row").count();
    await older.click();
    await expect.poll(() => admin.getByRole("row").count()).toBeGreaterThan(rows);
  }
  const text = (await admin.getByRole("table").innerText()).replace(/\s+/g, " ");
  for (const part of [
    "Unknown user Failed login",
    "Somebody, as carla Failed login",
    "carla Uploaded a file",
    "with dan 8 bytes",
    "dan Downloaded a file",
    "carla Removed access to a file",
    "carla Finished a recovery",
    "carla Changed the password",
    "test-admin Disabled a user carla",
    "test-admin Enabled a user carla",
    "test-admin Changed the sign-up mode invite only",
    "frank Signed up with an invite",
  ]) {
    expect(text).toContain(part);
  }
  for (const secret of [UNKNOWN_NAME, FILE, CARLA.password, carlaCode, invite]) {
    expect(text).not.toContain(secret);
  }
  saveState({
    storyPassword: CARLA.password,
    storyNewPassword: NEW_PASSWORD,
    storyLaterPassword: LATER_PASSWORD,
    storyFileName: FILE,
    unknownName: UNKNOWN_NAME,
    invite,
  });
  await menu(admin).getByRole("button", { name: "Log out" }).click();
  await expect(admin.getByText("You are logged out.")).toBeVisible();
});

test("a false address header does not avoid the request limit", async ({ request }) => {
  const statuses: number[] = [];
  for (let i = 0; i < 70; i += 1) {
    const reply = await request.post("/api/recovery/start", {
      headers: {
        Origin: "http://localhost:8090",
        "X-Real-IP": `10.1.1.${String(i)}`,
        "X-Forwarded-For": `10.1.2.${String(i)}`,
      },
      data: { loginName: "nobody-here", recoveryProof: "A".repeat(43) },
    });
    statuses.push(reply.status());
  }
  expect(statuses.at(0)).toBe(401);
  expect(statuses.at(-1)).toBe(429);
});
