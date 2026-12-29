// The movement of the pages: that it plays, that it can be paused, and that it can be off.
import { expect, test, type Page } from "@playwright/test";

import { openPage, signUp } from "./helpers";

const NAME = "molly";
const PASSWORD = "Four-Red-lanterns-4";

/** The names of the animations that are running now. */
const running = (page: Page) =>
  page.evaluate(() => [
    ...new Set(
      document
        .getAnimations()
        .filter((animation) => animation.playState === "running")
        .map((animation) => (animation as CSSAnimation).animationName),
    ),
  ]);

const hiddenSections = (page: Page) => page.locator(".reveal.is-hidden");

async function logIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("User ID").fill(NAME);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "My files" })).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  const page = await openPage(browser);
  await signUp(page, undefined, NAME, PASSWORD);
  await page.context().close();
});

test("the home page shows a file being locked and split, and the loop can be paused", async ({ page }) => {
  await page.goto("/");
  await expect.poll(() => running(page)).toEqual(expect.arrayContaining(["parcel-page", "parcel-piece", "shackle"]));
  await expect(page.locator(".parcel.is-piece")).toHaveCount(5);

  await page.getByRole("button", { name: "Pause the animation" }).press("Enter");
  await expect.poll(() => running(page)).toEqual([]);
  await page.getByRole("button", { name: "Play the animation" }).press("Enter");
  await expect.poll(() => running(page)).toContain("parcel-page");
});

test("the sections of the home page appear while scrolling", async ({ page }) => {
  await page.goto("/");
  const limits = page.locator("#limits");
  await expect(limits).toHaveClass(/is-hidden/);
  await expect(limits).toHaveCSS("opacity", "0");
  await limits.scrollIntoViewIfNeeded();
  await expect(limits).toHaveCSS("opacity", "1");
  await expect(limits).not.toHaveClass(/is-hidden/);
});

test("a node that goes down looks different at once, and gets no piece", async ({ page }) => {
  let down = false;
  await page.route("**/api/health/ready", async (route) => {
    const response = await route.fetch();
    const health = (await response.json()) as { services: Record<string, string> };
    if (down) health.services["node2"] = "down";
    await route.fulfill({ response, json: health });
  });
  await page.goto("/");
  const node = page.locator('.hero-node[data-point="node2"]');
  await expect(node).toHaveClass(/is-up/);
  down = true;
  await page.reload();
  await expect(node).toHaveClass(/is-down/);
  await expect(node).toHaveCSS("animation-name", "node-lost");
  await expect(page.locator(".parcel.is-piece")).toHaveCount(4);
});

test("an upload shows the pieces on their way, and the new file slides in", async ({ page }) => {
  await logIn(page);
  await page.route("**/chunks/*", async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.continue();
  });
  // The effects are short, so the page itself notes every one that starts.
  await page.evaluate(() => {
    const seen = new Set<string>();
    Object.assign(window, { seen });
    document.addEventListener("animationstart", (event) => seen.add(event.animationName));
  });
  await page.getByTestId("file-input").setInputFiles({
    name: "moving.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("moving"),
  });
  await expect(page.locator(".upload-picture .parcel.is-piece")).toHaveCount(5);
  await expect(page.getByRole("row").filter({ hasText: "moving.txt" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen]))
    .toEqual(expect.arrayContaining(["parcel-on-its-way", "slide-in", "ring", "pop"]));
  await expect(page.locator(".upload-picture .parcel")).toHaveCount(0);
  await expect(page.locator(".stat").first().locator("strong")).toHaveText("1");
});

test("nothing moves for people who want less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator(".hero-node.is-up")).toHaveCount(5);
  await expect(hiddenSections(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pause the animation" })).toBeHidden();
  for (const parcel of await page.locator(".parcel").all()) await expect(parcel).toBeHidden();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

  await logIn(page);
  await page.getByTestId("file-input").setInputFiles({
    name: "still.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("still"),
  });
  await expect(page.getByRole("row").filter({ hasText: "still.txt" })).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
