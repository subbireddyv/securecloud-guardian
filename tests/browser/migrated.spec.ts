// scripts/check.ps1 takes the tables back to the version without personal details and forward
// again, so every account here looks like one from before this change.
import { expect, test, type Page } from "@playwright/test";

import { detailsOf, readState } from "./helpers";

async function logIn(page: Page, name: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("User ID").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(readState()["password"] ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
}

test("an account from before the change works and can add its details @migrated", async ({ page }) => {
  const { email, phone } = detailsOf("alice");
  await logIn(page, email);
  await expect(page.getByRole("alert")).toHaveText("Wrong user name or password.");
  await logIn(page, "alice");
  const file = page.getByRole("row").filter({ hasText: "quarterly-salaries-zebra.txt" });
  const waiting = page.waitForEvent("download");
  await file.getByRole("button", { name: "Download" }).click();
  expect(await (await waiting).failure()).toBeNull();

  // This account had to type parts of its code, so the code counts as saved.
  await expect(page.getByRole("region", { name: "Reminder" })).toHaveCount(0);
  await page.getByRole("link", { name: "Add them on the Account page" }).click();
  await expect(page.getByText("You saved your code")).toBeVisible();
  await expect(page.getByText("Not added yet")).toHaveCount(3);
  await page.getByLabel("First name").fill("Alice");
  await page.getByLabel("Last name").fill("Example");
  await page.getByRole("button", { name: "Save the name" }).click();
  await expect(page.getByText("Your name is saved.")).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Phone number").fill(phone);
  await page.getByLabel("Your password, to save the change").fill(readState()["password"] ?? "");
  await page.getByRole("button", { name: "Save email and phone" }).click();
  await expect(page.getByText("Your email and phone number are saved.")).toBeVisible();
  for (const name of [email, phone, "alice"]) {
    await logIn(page, name);
    await expect(file).toBeVisible();
    await expect(page.getByText("Your account has no name")).toHaveCount(0);
  }
});
