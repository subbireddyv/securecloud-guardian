import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

import AxeBuilder from "@axe-core/playwright";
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

export async function readRecoveryCode(page: Page): Promise<string> {
  const groups = page.getByTestId("recovery-code").locator("span");
  await expect(groups.first()).toBeVisible();
  return (await groups.allTextContents()).join("-");
}

/** Says that the recovery code on the page is saved, and returns the code. */
export async function saveRecoveryCode(page: Page): Promise<string> {
  const code = await readRecoveryCode(page);
  await page.getByRole("button", { name: "I saved it" }).click();
  return code;
}

export const SKIP_WARNING =
  "If you forget your password and have no recovery code, nobody can open your files again.";

/** Continues without the recovery code, after the warning, and returns the code. */
export async function skipRecoveryCode(page: Page): Promise<string> {
  const code = await readRecoveryCode(page);
  await page.getByRole("button", { name: "Skip for now" }).click();
  const dialog = page.getByRole("dialog", { name: "Continue without a recovery code?" });
  await expect(dialog.getByText(SKIP_WARNING, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Continue without it" }).click();
  return code;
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
      await recovery.finish();
      return recovery.code;
    },
    { ...detailsOf(username), password, inviteToken: invite },
  );
}

export async function checkAccessibility(page: Page, what: string): Promise<void> {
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
