// Activity warnings. scripts/check.ps1 moves the activity of the first test into the past and
// lets the real service look at it. No test writes a warning itself.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { logIn, openPage, readState, saveState, signUp, type TestPage } from "./helpers";

const PASSWORD = "Seven-Quiet-0wls";
const DAYS = 12;

/** Each login becomes one day. On the last one, wanda shares far more than ever before. */
test("four users work for some days @history", async ({ browser }) => {
  test.setTimeout(90_000);
  const names = ["wanda", "walter", "wilma", "winnie"];
  const pages = new Map<string, Page>();
  for (const name of names) {
    const page = await openPage(browser);
    await signUp(page, undefined, name, PASSWORD);
    pages.set(name, page);
  }
  saveState({ warningsPassword: PASSWORD });
  const work = async (name: string, friend: string, days: number, shares: (day: number) => number) => {
    const page = pages.get(name);
    if (!page) throw new Error("no page");
    for (let day = 0; day < days; day += 1) {
      await logIn(page, name, PASSWORD);
      const times = shares(day);
      if (times === 0) continue;
      await page.evaluate(
        async ([other, count]) => {
          const { session } = window as unknown as TestPage;
          await session.upload(new Blob(["work"]), "work.txt");
          const [file] = await session.listFiles();
          if (!file) throw new Error("no file");
          await session.download(file);
          const person = await session.findPerson(other);
          for (let i = 0; i < count; i += 1) {
            await session.share(file, person);
            await session.removeShare(file.id, person.userId);
          }
        },
        [friend, times] as const,
      );
    }
  };
  await Promise.all([
    work("wanda", "walter", DAYS, (day) => (day === DAYS - 1 ? 45 : 1)),
    work("walter", "wanda", DAYS, () => 1),
    // Enough actions but only a few days, and enough days but only a few actions.
    // The model has no opinion on them, but the rules have.
    work("wilma", "walter", 3, (day) => (day === 2 ? 20 : 12)),
    work("winnie", "walter", 9, () => 0),
  ]);
});

const adminPage = async (page: Page) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill("test-admin");
  await page.getByLabel("Password", { exact: true }).fill(readState()["adminPassword"] ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
};

const open = async (page: Page, title: string) => {
  const opener = page.getByRole("button", { name: "Open the menu" });
  if (await opener.isVisible()) await opener.click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
};

async function check(page: Page, name: string): Promise<void> {
  const wider = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wider, name).toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => `${name}: ${id} ${String(nodes[0]?.html)}`)).toEqual([]);
}

for (const theme of ["dark", "light"]) {
  for (const width of [320, 390, 1280]) {
    test(`the page fits and follows the accessibility rules, ${theme}, ${String(width)} wide @warnings`, async ({
      page,
    }) => {
      if (theme === "light") await page.addInitScript(() => localStorage.setItem("theme", "light"));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 800 });
      await adminPage(page);
      await expect(page.getByText("2 open warnings", { exact: true })).toBeVisible();
      await check(page, "overview");
      await open(page, "Activity warnings");
      await expect(page.getByRole("button", { name: "Review user wanda" })).toBeVisible();
      await check(page, "warnings");
      await page.getByRole("button", { name: "Review user wanda" }).click();
      await expect(page.getByRole("dialog").getByRole("listitem").first()).toBeVisible();
      await check(page, "review");
    });
  }
}

test("users and visitors cannot see or close warnings @warnings", async ({ browser, request }) => {
  const page = await openPage(browser);
  await logIn(page, "walter", PASSWORD);
  const status = (method: string, path: string) =>
    page.evaluate(
      async ([m, p]) =>
        (
          await fetch(p, {
            method: m,
            ...(m === "POST" && {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ state: "fine", score: 50 }),
            }),
          })
        ).status,
      [method, path] as const,
    );
  expect(await status("GET", "/api/warnings")).toBe(403);
  expect(await status("POST", "/api/warnings/1/close")).toBe(403);
  expect((await request.get("/api/warnings")).status()).toBe(401);
});

test("an admin reviews a warning and closes it with the keyboard @warnings", async ({ page }) => {
  await adminPage(page);
  await page.getByRole("link", { name: "See the activity warnings" }).click();
  const table = page.getByRole("table", { name: "Open warnings" });
  const row = table.getByRole("row").filter({ hasText: "wanda" });
  await expect(row).toContainText(/45 (shares|files or shares removed) in (10 minutes|24 hours), usual is 1, the rule warns from \d+/);
  // The model agrees, and the same event is only one warning.
  await expect(row).toContainText("Both");
  await expect(row).toHaveCount(1);
  const score = Number(await row.locator(".score").textContent());
  expect(score).toBeGreaterThan(47);
  expect(score).toBeLessThanOrEqual(100);
  const newUser = table.getByRole("row").filter({ hasText: "wilma" });
  await expect(newUser).toContainText("Rule");
  await expect(newUser).toContainText("20 shares in 10 minutes");
  // Walter did the same work on every day.
  await expect(table).not.toContainText("walter");
  await expect(page.getByText("not a probability")).toBeVisible();
  const newUsers = page.getByRole("region", { name: "Not enough activity yet" });
  for (const name of ["test-admin", "wilma", "winnie"]) await expect(newUsers).toContainText(name);
  await expect(newUsers).not.toContainText("wanda");
  await expect(page.getByRole("region", { name: "How well it works" })).toContainText(
    "Tested on simulated activity.",
  );

  // Closing needs the score that was seen, because an open warning can still be raised.
  const outdated = await page.evaluate(async () => {
    const { open } = (await (await fetch("/api/warnings")).json()) as { open: { id: number; score: number }[] };
    const reply = await fetch(`/api/warnings/${String(open[0]?.id)}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "fine", score: (open[0]?.score ?? 0) - 10 }),
    });
    return reply.status;
  });
  expect(outdated).toBe(404);

  await row.getByRole("button", { name: "Review user" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Review wanda" });
  await expect(dialog.getByRole("listitem").first()).toContainText("Removed access to a file");
  await page.keyboard.press("Escape");
  await expect(row.getByRole("button", { name: "Review user" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("The warning about wanda is closed as fine.")).toBeVisible();
  await expect(table).not.toContainText("wanda");
  await expect(page.getByRole("table", { name: "Closed warnings" })).toContainText("Looks fineby test-admin");

  // A closed warning stays as it is.
  const again = await page.evaluate(async () => {
    const { closed } = (await (await fetch("/api/warnings")).json()) as {
      closed: { id: number; score: number }[];
    };
    const reply = await fetch(`/api/warnings/${String(closed[0]?.id)}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "handled", score: closed[0]?.score }),
    });
    return reply.status;
  });
  expect(again).toBe(404);

  // The warning changed nothing for the user.
  await open(page, "Users");
  await expect(page.getByRole("row").filter({ hasText: "wanda" })).toContainText("Active");
  await open(page, "Audit log");
  await expect(page.getByRole("row").filter({ hasText: "Closed a warning as fine" })).toContainText("wanda");
});

test("everything else works while the activity service is stopped @activity-down", async ({ browser, page }) => {
  const user = await openPage(browser);
  await logIn(user, "wanda", PASSWORD);
  const text = await user.evaluate(async () => {
    const { session } = window as unknown as TestPage;
    const id = await session.upload(new Blob(["still works"]), "while-stopped.txt");
    const file = (await session.listFiles()).find((item) => item.id === id);
    if (!file) throw new Error("no file");
    await session.share(file, await session.findPerson("walter"));
    const { content } = await session.download(file);
    await session.deleteFile(id);
    return content.text();
  });
  expect(text).toBe("still works");
  expect((await (await page.request.get("/api/health/ready")).json()).status).toBe("ok");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await adminPage(page);
  await open(page, "Users");
  await open(page, "Activity warnings");
  await expect(page.getByRole("heading", { name: "The activity check is not running" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Closed warnings" })).toContainText("wanda");
  await check(page, "not running");
});
