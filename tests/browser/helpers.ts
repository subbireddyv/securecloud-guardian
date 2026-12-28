import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

import type { Browser, Page } from "@playwright/test";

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

export async function signUp(
  page: Page,
  invite: string | undefined,
  username: string,
  password: string,
): Promise<string> {
  return page.evaluate(
    async ([token, name, secret]) => {
      const { api } = window as unknown as TestPage;
      const recovery = await api.signUp(token, name, secret);
      const groups = recovery.code.split("-");
      await recovery.confirm(recovery.askedGroups.map((position) => groups[position] ?? ""));
      return recovery.code;
    },
    [invite, username, password] as const,
  );
}
