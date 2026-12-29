// Folders: choosing, dropping, opening, searching and deleting them, using the pages.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type FileChooser, type Page } from "@playwright/test";

import { openPage, saveState, signUp } from "./helpers";

test.describe.configure({ mode: "serial" });

const NAME = "fiona";
const FRIEND = "frida";
const PASSWORD = "Seven-Blue-kites-7";
const FOLDER = "zz-Holiday-pictures-zz";
const INNER = "day-one-by-the-sea";

let page: Page;

const panel = () => page.getByRole("region", { name: "Uploads" });
const row = (name: string) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
const breadcrumb = () => page.getByRole("navigation", { name: "Open folder" });

async function logIn(target: Page, name: string, password: string): Promise<void> {
  await target.goto("/login");
  await target.getByLabel("User ID").fill(name);
  await target.getByLabel("Password", { exact: true }).fill(password);
  await target.getByRole("button", { name: "Log in" }).click();
  await expect(target.getByRole("heading", { level: 1, name: "My files" })).toBeVisible();
}

/** Makes a real folder on the disk, as a person would have it. */
function makeFolder(name: string, files: Record<string, string>): string {
  const root = join("/tmp", name);
  mkdirSync(root, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

interface FakeEntry {
  name: string;
  size?: number;
  children?: FakeEntry[];
}

/** A test cannot drag a real folder, so the browser's own entries are replaced by these. */
const dropEntries = (entries: FakeEntry[]) =>
  page.evaluate((all) => {
    const build = (entry: FakeEntry): object => ({
      name: entry.name,
      isFile: !entry.children,
      isDirectory: Boolean(entry.children),
      file: (done: (file: File) => void) => {
        done(new File([new Uint8Array(entry.size ?? 1)], entry.name));
      },
      createReader: () => {
        // In parts, as a browser gives a large folder.
        const waiting = (entry.children ?? []).map(build);
        return {
          readEntries: (done: (part: object[]) => void) => {
            done(waiting.splice(0, 2));
          },
        };
      },
    });
    const data = new DataTransfer();
    const built = all.map(build);
    for (const entry of all) data.items.add(new File(["x"], entry.name));
    let next = 0;
    const real = DataTransferItem.prototype.webkitGetAsEntry;
    DataTransferItem.prototype.webkitGetAsEntry = () => (built[next++] ?? null) as FileSystemEntry | null;
    const zone = document.querySelector(".drop-zone");
    for (const type of ["dragover", "drop"]) {
      zone?.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    }
    DataTransferItem.prototype.webkitGetAsEntry = real;
  }, entries);

const usedBytes = () => page.evaluate(async () => (await (await fetch("/api/account")).json()).usedBytes as number);

test.beforeAll(async ({ browser }) => {
  const client = await openPage(browser);
  await signUp(client, undefined, NAME, PASSWORD);
  await signUp(client, undefined, FRIEND, PASSWORD);
  await client.context().close();
  page = await (await browser.newContext()).newPage();
  await logIn(page, NAME, PASSWORD);
  saveState({ foldersPassword: PASSWORD, folderName: FOLDER, innerFolderName: INNER });
});

test("the whole box opens the menu, with the mouse and with the keyboard", async () => {
  const box = page.locator(".drop-zone");
  // Watching starts before the first click. Otherwise the file window can open unnoticed.
  const choosers: FileChooser[] = [];
  page.on("filechooser", (chooser) => choosers.push(chooser));
  await expect(box.getByRole("button")).toHaveText("Drop files or folders here, or click to choose");
  // A corner of the box, far away from the text.
  await box.click({ position: { x: 8, y: 8 } });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Choose files", "Choose a folder"]);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await page.emulateMedia({ reducedMotion: null });
  await page.getByRole("heading", { level: 1 }).click();
  await expect(menu).toHaveCount(0);

  await box.getByRole("button").focus();
  for (const isFolder of [false, true]) {
    await page.keyboard.press("Enter");
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    if (isFolder) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect.poll(() => choosers.length).toBe(isFolder ? 2 : 1);
    const chooser = choosers.at(-1);
    expect(chooser?.isMultiple()).toBe(true);
    expect(await chooser?.element().evaluate((input: HTMLInputElement) => input.webkitdirectory)).toBe(isFolder);
    await expect(box.getByRole("button")).toBeFocused();
  }
});

test("a device that cannot choose folders shows only files", async ({ browser }) => {
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await phone.addInitScript(() => {
    delete (HTMLInputElement.prototype as unknown as Record<string, unknown>)["webkitdirectory"];
  });
  await logIn(phone, NAME, PASSWORD);
  await phone.locator(".drop-zone").click();
  await expect(phone.getByRole("menuitem")).toHaveText(["Choose files"]);
  await phone.context().close();
});

test("a chosen folder is shown first, then uploaded with its structure", async () => {
  const root = makeFolder(FOLDER, {
    "map.txt": "map", [`${INNER}/swim.txt`]: "swim", [`${INNER}/lunch.txt`]: "lunch", "day two/hike.txt": "hike",
  });
  await page.getByTestId("drop-folder-input").setInputFiles(root);
  const dialog = page.getByRole("dialog", { name: `Upload the folder ${FOLDER}?` });
  await expect(dialog).toContainText("4 files, 16 bytes in total.");
  await expect(dialog).toContainText("Empty folders are skipped.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await usedBytes()).toBe(0);

  const names: string[] = [];
  page.on("request", (request) => names.push(`${request.url()} ${request.postData() ?? ""}`));
  await page.getByTestId("file-folder-input").setInputFiles(root);
  await dialog.getByRole("button", { name: "Upload 4 files" }).click();
  await expect(panel()).toContainText(`${FOLDER} 4 of 4 files`);
  await expect(row(FOLDER)).toContainText("4 files");
  for (const name of [FOLDER, INNER, "swim.txt"]) expect(names.join("\n")).not.toContain(name);
  expect(names.join("\n")).toContain("encryptedFolder");

  await page.reload();
  await logIn(page, NAME, PASSWORD);
  await expect(page.getByRole("row").filter({ has: page.locator(".file-name") })).toHaveCount(1);
  await page.getByRole("button", { name: `Open ${FOLDER}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: `Files in ${FOLDER}` })).toBeFocused();
  await expect(row("map.txt")).toBeVisible();
  await row(INNER).getByRole("button", { name: `Open ${INNER}` }).click();
  await expect(row("swim.txt")).toBeVisible();
  await expect(row("map.txt")).toHaveCount(0);
  await expect(breadcrumb().getByRole("listitem")).toHaveText(["My files", FOLDER, INNER]);
  await breadcrumb().getByRole("button", { name: "Back" }).click();
  await expect(row("map.txt")).toBeVisible();
  await breadcrumb().getByRole("button", { name: "My files" }).click();
  await expect(breadcrumb()).toHaveCount(0);
  // Nothing about the folder is in the address or the history.
  expect(await page.evaluate(() => location.href + JSON.stringify(history.state))).not.toContain(FOLDER);
});

test("the search finds files in all folders, and says where they are", async () => {
  await page.getByRole("searchbox", { name: "Search files" }).fill("hike");
  await expect(row("hike.txt")).toContainText(`In ${FOLDER} / day two`);
  await expect(page.getByRole("row").filter({ has: page.locator(".file-name") })).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Search files" }).fill("");
});

test("a dropped folder goes into the open one, and problems are named before", async () => {
  await page.getByRole("button", { name: `Open ${FOLDER}`, exact: true }).click();
  await dropEntries([
    {
      name: "more",
      children: [
        { name: "one.txt" }, { name: "nothing here", children: [] },
        { name: "..", children: [{ name: "passwd" }] }, { name: "huge.bin", size: 400 * 1024 * 1024 + 1 },
        { name: "bad\u202Etxt.exe" },
      ],
    },
    { name: "loose.txt" },
  ]);
  const dialog = page.getByRole("dialog", { name: "Upload these files and folders?" });
  await expect(dialog).toContainText("3 files, 3 bytes in total.");
  await expect(dialog).toContainText(`They go into the open folder ${FOLDER}.`);
  await expect(dialog).toContainText("The limit is 400 MB for each file.more/huge.bin");
  await expect(dialog).toContainText("is not allowed.more/..");
  await expect(dialog).toContainText("Empty folders are skipped.more/nothing here");
  await dialog.getByRole("button", { name: "Upload 3 files" }).click();
  await expect(panel()).toContainText("3 of 3 files");
  await expect(row("loose.txt")).toBeVisible();
  await page.getByRole("button", { name: "Open more", exact: true }).click();
  await expect(row("one.txt")).toBeVisible();
  await expect(page.locator(".file-name").filter({ hasText: "badU+202Etxt.exe" })).toBeVisible();
  await breadcrumb().getByRole("button", { name: "My files" }).click();
});

test("a folder that needs more space than there is cannot be started", async () => {
  await page.route("**/api/account", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), limitBytes: 1000 } });
  });
  await page.reload();
  await logIn(page, NAME, PASSWORD);
  await expect(page.getByText("of 1000 bytes")).toBeVisible();
  await dropEntries([{ name: "big", children: [{ name: "a", size: 900 }, { name: "b", size: 900 }] }]);
  const dialog = page.getByRole("dialog", { name: "Upload the folder big?" });
  await expect(dialog).toContainText("There is not enough space.");
  await expect(dialog.getByRole("button", { name: "Upload 2 files" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.unroute("**/api/account");
  await page.reload();
  await logIn(page, NAME, PASSWORD);
});

test("failed files are listed and can be tried again", async () => {
  let count = 0;
  await page.route("**/api/uploads", async (route) => {
    count += 1;
    // The second and third file fail, and the fourth meets the limit per minute once.
    if (count === 2 || count === 3) await route.fulfill({ status: 503, json: { detail: "not_enough_nodes" } });
    else if (count === 4) await route.fulfill({ status: 429, json: { detail: "too_many_requests" } });
    else await route.continue();
  });
  await dropEntries([{ name: "retry", children: ["a", "b", "c", "d"].map((name) => ({ name: `${name}.txt` })) }]);
  await page.getByRole("dialog").getByRole("button", { name: "Upload 4 files" }).click();
  await expect(panel()).toContainText("Waiting, because the server takes 60 new files per minute.");
  await expect(panel()).toContainText("2 of 4 files", { timeout: 15_000 });
  await expect(panel()).toContainText("2 files not saved:");
  await expect(panel().getByRole("listitem").filter({ hasText: /^[bc]\.txt: Not enough storage nodes/ })).toHaveCount(2);
  await panel().getByRole("button", { name: "Try again" }).click();
  await expect(panel()).toContainText("4 of 4 files");
  await expect(panel()).not.toContainText("not saved");
  await page.unroute("**/api/uploads");
  await expect(row("retry")).toContainText("4 files");
});

test("a folder upload can be cancelled, and the finished files stay", async () => {
  await page.getByRole("button", { name: "Clear this list" }).click();
  const before = await usedBytes();
  let count = 0;
  await page.route("**/chunks/0", async (route) => {
    count += 1;
    if (count <= 2) await route.continue();
    // The third file never gets an answer, so the upload is running when it is cancelled.
  });
  await dropEntries([{ name: "stopped", children: Array.from({ length: 40 }, (_, i) => ({ name: `${String(i)}.txt` })) }]);
  await page.getByRole("dialog").getByRole("button", { name: "Upload 40 files" }).click();
  await expect(panel()).toContainText("2 of 40 files");
  await panel().getByRole("button", { name: "Cancel the upload of stopped" }).click();
  await expect(panel()).toContainText("Cancelled. The files that were saved before stay.");
  await expect(row("stopped")).toContainText("2 files");
  await expect.poll(usedBytes).toBe(before + 2 * 17);
  await page.unroute("**/chunks/0");
});

test("deleting a folder asks first and says how many files it has", async () => {
  const others = await usedBytes();
  await page.getByRole("button", { name: `Delete folder ${FOLDER}` }).click();
  const dialog = page.getByRole("dialog", { name: "Delete this folder?" });
  await expect(dialog).toContainText(`${FOLDER} has 7 files, also counting the folders inside it.`);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(row(FOLDER)).toBeVisible();
  await page.getByRole("button", { name: `Delete folder ${FOLDER}` }).click();
  await dialog.getByRole("button", { name: "Delete 7 files" }).click();
  await expect(row(FOLDER)).toHaveCount(0);
  await expect(row("retry")).toBeVisible();
  expect(await usedBytes()).toBeLessThan(others);
});

test("a shared file does not tell the receiver its folder", async ({ browser }) => {
  await page.getByRole("button", { name: "Open retry", exact: true }).click();
  await row("a.txt").getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Exact user ID").fill(FRIEND);
  await dialog.getByRole("button", { name: "Find" }).click();
  await dialog.getByRole("button", { name: `Share with ${FRIEND}` }).click();
  await expect(dialog.getByRole("status")).toContainText(`Shared with ${FRIEND}.`);
  const friend = await (await browser.newContext()).newPage();
  await logIn(friend, FRIEND, PASSWORD);
  const entries = await friend.evaluate(async () => (await fetch("/api/files")).json());
  expect((entries as { encryptedFolder: null }[]).map(({ encryptedFolder }) => encryptedFolder)).toEqual([null]);
  await friend.context().close();
  // The server cannot move a file into another folder, or change the name of one.
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.route("**/api/files", async (route) => {
    const response = await route.fetch();
    const files = (await response.json()) as { encryptedFolder: string }[];
    const [first, second] = files;
    if (first && second) [first.encryptedFolder, second.encryptedFolder] = [second.encryptedFolder, first.encryptedFolder];
    await route.fulfill({ response, json: files });
  });
  await page.reload();
  await logIn(page, NAME, PASSWORD);
  await expect(page.getByText("Its folder was damaged or changed.")).toHaveCount(2);
  await page.unroute("**/api/files");
});

test("the folder pages fit a phone and have no accessibility problem", async () => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await logIn(page, NAME, PASSWORD);
  for (const width of [320, 390, 800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await expect(row("retry")).toBeVisible();
    expect(await overflow(), `list at ${String(width)}`).toBe(0);
    await page.getByRole("button", { name: "Open retry", exact: true }).click();
    await expect(row("b.txt")).toBeVisible();
    expect(await overflow(), `folder at ${String(width)}`).toBe(0);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
    expect(await overflow(), `menu at ${String(width)}`).toBe(0);
    await page.keyboard.press("Escape");
    await breadcrumb().getByRole("button", { name: "Back" }).click();
  }
});
