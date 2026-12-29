import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

import { expect, type Browser, type Page } from "@playwright/test";

import type * as Client from "../../frontend/src/api";

export interface TestPage {
  api: typeof Client & { toBase64Url: (bytes: Uint8Array) => string };
  session: Client.Session;
}

const STATE_FILE = "/state/state.json";
const CLIENT_PATH = "/e2e/client.js";

export type State = Record<string, string>;

/** Shared between test runs, because nodes are stopped and started in between. */
export function readState(): State {
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
}

export function saveState(changes: State, start = false): void {
  writeFileSync(STATE_FILE, JSON.stringify({ ...(start ? {} : readState()), ...changes }));
}

/** Opens the real page in a new browser profile and loads the client next to it. */
export async function openPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route("**/e2e/*.js", (route) =>
    route.fulfill({
      path: `/client/${basename(route.request().url())}`,
      contentType: "text/javascript",
    }),
  );
  await page.goto("/");
  await page.evaluate(async (path) => {
    (window as unknown as TestPage).api = (await import(path)) as TestPage["api"];
  }, CLIENT_PATH);
  return page;
}

export async function logIn(page: Page, username: string, password: string): Promise<void> {
  await page.evaluate(
    async ([name, secret]) => {
      const w = window as unknown as TestPage;
      w.session = await w.api.logIn(name, secret);
    },
    [username, password] as const,
  );
}

/** Made-up details that are different for every user ID. */
export function detailsOf(username: string) {
  const name = username.trim().toLowerCase();
  const number = parseInt(createHash("sha256").update(name).digest("hex").slice(0, 12), 16) % 1e7;
  return {
    username,
    firstName: "Maya",
    lastName: "Example",
    email: `${name}@example.com`,
    phone: `+1555${String(number).padStart(7, "0")}`,
  };
}

/** Fills in the whole sign-up form, except the invite code. */
export async function fillSignUp(page: Page, username: string, password: string): Promise<void> {
  const details = detailsOf(username);
  await page.getByLabel("First name").fill(details.firstName);
  await page.getByLabel("Last name").fill(details.lastName);
  await page.getByLabel("Phone number").fill(details.phone);
  await page.getByLabel("Email").fill(details.email);
  await page.getByLabel("User ID").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Re-enter password", { exact: true }).fill(password);
}

/** Goes through the page with the recovery code, and returns the code. */
export async function typeRecoveryCode(page: Page, finish: string): Promise<string> {
  const code = page.getByTestId("recovery-code").locator("span");
  await expect(code.first()).toBeVisible();
  const groups = await code.allTextContents();
  await page.getByRole("button", { name: "I saved the code" }).click();
  const labels = page.locator("label", { hasText: /^Group/ });
  await expect(labels).toHaveCount(3);
  for (const label of await labels.allTextContents()) {
    await page.getByLabel(label, { exact: true }).fill(groups[Number(label.slice(6)) - 1] ?? "");
  }
  await page.getByRole("button", { name: finish }).click();
  return groups.join("-");
}

export async function signUp(
  page: Page,
  invite: string | undefined,
  username: string,
  password: string,
): Promise<string> {
  return page.evaluate(
    async (account) => {
      const { api } = window as unknown as TestPage;
      const recovery = await api.signUp(account);
      const groups = recovery.code.split("-");
      await recovery.confirm(recovery.askedGroups.map((position) => groups[position] ?? ""));
      return recovery.code;
    },
    { ...detailsOf(username), password, inviteToken: invite },
  );
}
