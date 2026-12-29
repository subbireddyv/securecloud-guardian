// Personal details, the three ways to log in, and deleting an account, using the pages.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { detailsOf, fillSignUp, readState, saveState } from "./helpers";

test.describe.configure({ mode: "serial" });

const PASSWORD = "Pine-cones-4-tea";
const NEW_PASSWORD = "Slow-r1ver-boats";
const MAYA = { ...detailsOf("maya-accounts"), firstName: "Mayabelle", lastName: "Sampleton" };
const NEW_EMAIL = "another-maya@example.com";
const WRONG = "Wrong user name or password.";

let maya: Page;

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });

const openAccount = async (page: Page) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Account" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
};

async function logIn(page: Page, name: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("User ID, email or phone number").fill(name);
  await field(page, "Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

const loggedIn = (page: Page) => expect(page.getByRole("heading", { level: 1, name: "My files" })).toBeVisible();

async function typeRecoveryCode(page: Page, finish: string): Promise<string> {
  const groups = await page.getByTestId("recovery-code").locator("span").allTextContents();
  await page.getByRole("button", { name: "I saved the code" }).click();
  for (const label of await page.locator("label", { hasText: /^Group/ }).allTextContents()) {
    await field(page, label).fill(groups[Number(label.slice(6)) - 1] ?? "");
  }
  await page.getByRole("button", { name: finish }).click();
  return groups.join("-");
}

test.beforeAll(async ({ browser }) => {
  maya = await (await browser.newContext()).newPage();
});

test("every page asks for a login first", async () => {
  for (const path of [
    "/files", "/shared", "/nodes", "/account", "/admin", "/admin/users", "/admin/invites",
    "/admin/warnings", "/admin/audit", "/admin/settings",
  ]) {
    await maya.goto(path);
    await expect(maya.getByRole("heading", { name: "Log in to your files" }), path).toBeVisible();
    await expect(maya.getByRole("complementary"), path).toHaveCount(0);
  }
});

test("sign-up checks every field and says what to change", async () => {
  await maya.goto("/signup");
  await maya.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(maya.getByRole("alert")).toContainText("Some fields need a change.");
  await expect(field(maya, "First name")).toBeFocused();
  const wrong: [string, string, RegExp][] = [
    ["First name", " ", /first name/],
    ["Last name", "42", /last name/],
    ["Phone number", "202 555 0123", /country code/],
    ["Email", "maya@example", /full email address/],
    ["User ID", "ma", /3 to 32 characters/],
    ["Password", "short", /does not meet every rule/],
    ["Re-enter password", "other", /not the same/],
  ];
  for (const [label, value] of wrong) await field(maya, label).fill(value);
  await maya.getByRole("button", { name: "Continue", exact: true }).click();
  for (const [label, , problem] of wrong) {
    await expect(field(maya, label)).toHaveAttribute("aria-invalid", "true");
    await expect(field(maya, label)).toHaveAccessibleDescription(problem);
  }
  await fillSignUp(maya, MAYA.username, PASSWORD);
  await field(maya, "First name").fill(MAYA.firstName);
  await field(maya, "Last name").fill(MAYA.lastName);
  await maya.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(maya.getByTestId("recovery-code")).toBeVisible();
  await typeRecoveryCode(maya, "Create the account");
  await expect(maya.getByText("Your account is ready.")).toBeVisible();
});

test("an email or phone of somebody else is refused", async ({ page }) => {
  await page.goto("/signup");
  for (const [label, value] of [["Email", MAYA.email.toUpperCase()], ["Phone number", MAYA.phone]] as const) {
    await fillSignUp(page, "somebody-new", PASSWORD);
    await field(page, label).fill(value);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(field(page, label)).toHaveAccessibleDescription(/Another account already uses/);
  }
});

test("user ID, email and phone log in, and every mistake looks the same", async () => {
  for (const [name, password] of [
    [MAYA.username, "wrong"], [MAYA.email, "wrong"], [MAYA.phone, "wrong"],
    ["nobody-here", PASSWORD], ["nobody@example.com", PASSWORD], ["+15550000000", PASSWORD], ["?!", PASSWORD],
  ] as const) {
    // The first reply must not show whose name this is. It has the same shape for everybody.
    const reply = maya.waitForResponse("**/api/login/start");
    await logIn(maya, name, password);
    await expect(maya.getByRole("alert")).toHaveText(WRONG);
    const started = (await (await reply).json()) as Record<string, string>;
    expect(Object.keys(started).sort()).toEqual(["loginId", "loginResponse"]);
    expect(started["loginResponse"]).toHaveLength(427);
  }
  const phone = `${MAYA.phone.slice(0, 2)} (${MAYA.phone.slice(2, 5)}) ${MAYA.phone.slice(5)}`;
  for (const name of [MAYA.username.toUpperCase(), MAYA.email.toUpperCase(), phone]) {
    await logIn(maya, name, PASSWORD);
    await loggedIn(maya);
  }
});

test("the first reply of a login does not link an email to its user ID", async ({ request }) => {
  // The same request for each name. A shared login record would answer with the same first bytes.
  const start = async (loginName: string) => {
    const reply = await request.post("/api/login/start", {
      headers: { Origin: "http://localhost:8090" },
      data: { loginName, loginRequest },
    });
    return ((await reply.json()) as { loginResponse: string }).loginResponse.slice(0, 42);
  };
  const waiting = maya.waitForRequest("**/api/login/start");
  await logIn(maya, "nobody-here", "x");
  const { loginRequest } = (await waiting).postDataJSON() as { loginRequest: string };
  const names = [MAYA.username, MAYA.email, MAYA.phone, "nobody-here"];
  const first = await Promise.all(names.map(start));
  expect(new Set(first).size).toBe(names.length);
  expect(await Promise.all(names.map(start))).toEqual(first);
});

test("the Account page shows and changes the details", async () => {
  await logIn(maya, MAYA.username, PASSWORD);
  await loggedIn(maya);
  await expect(maya.getByText("Your account has no name")).toHaveCount(0);
  await openAccount(maya);
  const about = maya.getByRole("region", { name: "About you" });
  await expect(about).toContainText(`${MAYA.firstName} ${MAYA.lastName}`);
  await expect(about).toContainText(MAYA.email);
  await expect(about).toContainText(MAYA.phone);

  await field(maya, "First name").fill("Mayara");
  await maya.getByRole("button", { name: "Save the name" }).click();
  await expect(about).toContainText(`Mayara ${MAYA.lastName}`);

  const save = maya.getByRole("button", { name: "Save email and phone" });
  const secret = field(maya, "Your password, to save the change");
  await field(maya, "Email").fill(NEW_EMAIL);
  await secret.fill("wrong");
  await save.click();
  await expect(maya.getByText("The password is wrong.")).toBeVisible();
  await expect(about).toContainText(MAYA.email);
  await field(maya, "Phone number").fill(detailsOf("alice").phone);
  await secret.fill(PASSWORD);
  await save.click();
  await expect(field(maya, "Phone number")).toHaveAccessibleDescription(/Another account already uses/);
  await field(maya, "Phone number").fill(MAYA.phone);
  await save.click();
  await expect(maya.getByText("Your email and phone number are saved.")).toBeVisible();
  await expect(about).toContainText(NEW_EMAIL);
  await logIn(maya, MAYA.email, PASSWORD);
  await expect(maya.getByRole("alert")).toHaveText(WRONG);
  await logIn(maya, NEW_EMAIL, PASSWORD);
  await loggedIn(maya);
});

test("a new password works for every name", async () => {
  await openAccount(maya);
  await field(maya, "Current password").fill(PASSWORD);
  await field(maya, "New password").fill(NEW_PASSWORD);
  await maya.getByRole("button", { name: "Change the password" }).click();
  await expect(maya.getByText("Your password is changed.")).toBeVisible();
  for (const name of [MAYA.username, NEW_EMAIL, MAYA.phone]) {
    await logIn(maya, name, PASSWORD);
    await expect(maya.getByRole("alert")).toHaveText(WRONG);
    await logIn(maya, name, NEW_PASSWORD);
    await loggedIn(maya);
  }
});

test("other users see only the user ID", async ({ page }) => {
  await logIn(page, "alice", readState()["password"] ?? "");
  await loggedIn(page);
  const reply = await page.evaluate(
    async (name) => (await fetch(`/api/receivers/${name}`)).json(),
    MAYA.username,
  );
  expect(Object.keys(reply as object).sort()).toEqual(["publicKey", "userId", "username"]);
  for (const name of [NEW_EMAIL, MAYA.phone]) {
    expect(await page.evaluate(async (n) => (await fetch(`/api/receivers/${encodeURIComponent(n)}`)).status, name)).not.toBe(200);
  }
});

test("an account is deleted only with the password and a confirmation", async () => {
  await logIn(maya, MAYA.username, NEW_PASSWORD);
  await loggedIn(maya);
  await maya.getByTestId("file-input").setInputFiles({ name: "last.txt", mimeType: "", buffer: Buffer.from("x") });
  await expect(maya.getByRole("row").filter({ hasText: "last.txt" })).toBeVisible();
  await openAccount(maya);
  await maya.getByRole("button", { name: "Delete my account" }).click();
  const dialog = maya.getByRole("dialog", { name: "Delete your account?" });
  await expect(dialog).toContainText("can never be used again");
  const { violations } = await new AxeBuilder({ page: maya }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  const confirm = dialog.getByRole("button", { name: "Delete my account" });
  await field(maya, "Your password").fill("wrong");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("The password is wrong.");
  await field(maya, "Your password").fill(NEW_PASSWORD);
  await confirm.click();
  await expect(maya.getByText("Your account is deleted.")).toBeVisible();
  expect((await maya.request.get("/api/account")).status()).toBe(401);
  for (const name of [MAYA.username, NEW_EMAIL, MAYA.phone]) {
    await logIn(maya, name, NEW_PASSWORD);
    await expect(maya.getByRole("alert")).toHaveText(WRONG);
  }
});

test("a deleted user ID stays taken, but the email and phone are free", async () => {
  await maya.goto("/signup");
  await fillSignUp(maya, MAYA.username, PASSWORD);
  await field(maya, "Email").fill(NEW_EMAIL);
  await maya.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(maya.getByLabel("User ID")).toHaveAccessibleDescription(/This user ID is taken/);
  await maya.getByLabel("User ID").fill("maya-again");
  await maya.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(maya.getByTestId("recovery-code")).toBeVisible();
  // Searched for in the whole database, because nothing of the deleted account may stay.
  saveState({
    deletedUsername: MAYA.username,
    deletedFirstName: MAYA.firstName,
    deletedLastName: MAYA.lastName,
    deletedEmail: MAYA.email,
    accountsPassword: PASSWORD,
    accountsNewPassword: NEW_PASSWORD,
    // These belong to accounts that still exist, so only the user tables may hold them.
    keptEmail: NEW_EMAIL,
    keptPhone: MAYA.phone,
  });
});
