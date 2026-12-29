// What an admin can do with people, and everything that a normal user must not reach.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { detailsOf, fillSignUp, readState, saveState, typeRecoveryCode } from "./helpers";

test.describe.configure({ mode: "serial" });

const PASSWORD = "Copper-kettles-88";
const NO_ID = "00000000-0000-4000-8000-000000000000";

let admin: Page;
let user: Page;
let adminInvite: string;

async function logIn(page: Page, name: string, password: string, title: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("User ID").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

const openPage = (page: Page, title: string) =>
  page.getByRole("complementary").getByRole("link", { name: title, exact: true }).click();

test.beforeAll(async ({ browser }) => {
  [admin, user] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
  await logIn(admin, "test-admin", readState()["adminPassword"] ?? "", "Overview");
  await logIn(user, "alice", readState()["password"] ?? "", "My files");
});

test("the server refuses every admin call of a normal user", async () => {
  const calls: [string, string, object?][] = [
    ["GET", "/overview"], ["GET", "/users"], ["GET", "/invites"], ["GET", "/audit"],
    ["GET", "/audit?user=alice"], ["GET", "/warnings"], ["GET", "/settings"],
    ["POST", "/invites", {}], ["POST", "/invites/admin", { loginId: "x".repeat(43), loginFinish: "x" }],
    ["DELETE", `/invites/${NO_ID}`], ["POST", `/users/${NO_ID}/disable`, {}],
    ["POST", `/users/${NO_ID}/enable`, {}], ["PUT", `/users/${NO_ID}/space-limit`, { limitBytes: null }],
    ["PUT", "/settings", { openSignUp: true, userLimitBytes: 1, totalLimitBytes: 1 }],
    ["POST", "/warnings/1/close", { state: "fine", score: 1 }],
  ];
  for (const [method, path, body] of calls) {
    const reply = await user.evaluate(
      async ([verb, target, data]) => {
        const response = await fetch(`/api${target}`, {
          method: verb,
          ...(data && { body: JSON.stringify(data), headers: { "Content-Type": "application/json" } }),
        });
        return [response.status, await response.json()] as const;
      },
      [method, path, body] as const,
    );
    expect(reply, `${method} ${path}`).toEqual([403, { detail: "not_allowed" }]);
  }
});

test("the public admin login of the online demo does not work here", async ({ page }) => {
  const password = "Demo@Cloud2026";
  await page.goto("/login");
  await page.getByLabel("User ID").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Wrong user name or password.");
  // Nobody can choose it either.
  await page.goto("/signup");
  await fillSignUp(page, "wants-demo", password);
  await expect(page.getByText("Not a common password: not yet")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("The password does not meet every rule in the list yet.")).toBeVisible();
});

test("a sign-up cannot ask for the role admin", async ({ request }) => {
  const { firstName, lastName, email, phone } = detailsOf("wants-more");
  const data = {
    username: "wants-more", firstName, lastName, email, phone, role: "admin",
    registrationRequests: { username: "x", email: "x", phone: "x" },
  };
  const headers = { Origin: "http://localhost:8090" };
  expect((await request.post("/api/signup/start", { headers, data })).status()).toBe(422);
});

test("an admin finds users by every detail, and the search is not sent", async () => {
  await openPage(admin, "Users");
  const alice = detailsOf("alice");
  const aliceRow = admin.getByRole("row").filter({ hasText: alice.email });
  await expect(aliceRow).toContainText(`${alice.firstName} ${alice.lastName}`);
  await expect(aliceRow).toContainText(alice.phone);
  await expect(aliceRow).toContainText("Active");
  await expect(aliceRow).toContainText(/ of .* GB/);
  // A narrow column once broke "Admin" and "Disable" in the middle of the word.
  await admin.setViewportSize({ width: 1280, height: 800 });
  for (const text of [aliceRow.getByRole("button", { name: /^Disable/ }), aliceRow.getByText("Active")]) {
    expect((await text.boundingBox())?.height).toBeLessThan(45);
  }
  const role = admin.getByRole("row").filter({ hasText: "(you)" }).getByRole("cell", { name: "Admin", exact: true });
  expect(await role.evaluate((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return range.getClientRects().length;
  })).toBe(1);
  const requests: string[] = [];
  admin.on("request", (request) => requests.push(request.url()));
  const search = admin.getByRole("searchbox", { name: "Search users" });
  const spaced = `${alice.phone.slice(0, 2)} ${alice.phone.slice(2, 5)} ${alice.phone.slice(5)}`;
  for (const text of ["ALICE@example", spaced, "alice"]) {
    await search.fill(text);
    await expect(aliceRow).toBeVisible();
    await expect(admin.getByRole("row").filter({ hasText: "test-admin" })).toHaveCount(0);
  }
  await search.fill("maya exam");
  await expect(aliceRow).toBeVisible();
  await search.fill("nobody has this");
  await expect(admin.getByText("No user has that name, email or phone.")).toBeVisible();
  await search.fill("");
  expect(requests.filter((url) => !url.includes("/api/health/") && !url.endsWith("/api/account"))).toEqual([]);
});

test("another admin needs the password of an admin and a code that works once", async ({ browser }) => {
  await openPage(admin, "Invites");
  await admin.getByRole("button", { name: "Invite an admin" }).click();
  const dialog = admin.getByRole("dialog", { name: "Invite an admin?" });
  // Colours are measured at rest, not while the dialog fades in.
  await admin.emulateMedia({ reducedMotion: "reduce" });
  const { violations } = await new AxeBuilder({ page: admin }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await dialog.getByLabel("Your password", { exact: true }).fill("wrong");
  await dialog.getByRole("button", { name: "Create the admin code" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The password is wrong.");
  await dialog.getByLabel("Your password", { exact: true }).fill(readState()["adminPassword"] ?? "");
  await dialog.getByRole("button", { name: "Create the admin code" }).click();
  await expect(admin.getByRole("heading", { name: "New admin invite code" })).toBeVisible();
  adminInvite = (await admin.getByTestId("invite-code").textContent()) ?? "";

  // An admin account can leave out the email address and the phone number.
  const page = await (await browser.newContext()).newPage();
  for (const name of ["second-admin", "third-admin"]) {
    await page.goto("/signup");
    await page.getByRole("button", { name: "I have an invite code" }).click();
    await fillSignUp(page, name, PASSWORD);
    await page.getByLabel("Email").fill("");
    await page.getByLabel("Phone number").fill("");
    await page.getByLabel("Invite code").fill(adminInvite);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    if (name === "third-admin") {
      await expect(page.getByLabel("Invite code")).toHaveAccessibleDescription(/wrong, used or too old/);
      break;
    }
    await typeRecoveryCode(page, "Create the account");
    await expect(page.getByText("Your account is ready.")).toBeVisible();
    await logIn(page, name, PASSWORD, "Overview");
    // The new admin has no way to files either.
    expect(await page.evaluate(async () => (await fetch("/api/files")).status)).toBe(403);
  }
  await page.context().close();
  await openPage(admin, "Audit log");
  await expect(admin.getByRole("row").filter({ hasText: "Created an invite" }).first()).toContainText("for an admin");
  saveState({ adminInvite, secondAdminPassword: PASSWORD });
});
