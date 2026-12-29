import { expect, test, type Page } from "@playwright/test";

interface TestWindow extends Window {
  violations: string[];
  ranBlockedCode?: boolean;
}

async function recordProblems(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.addInitScript(() => {
    const w = window as unknown as TestWindow;
    w.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      w.violations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  return problems;
}

const violations = (page: Page) =>
  page.evaluate(() => (window as unknown as TestWindow).violations);

const ranBlockedCode = (page: Page) =>
  page.evaluate(() => (window as unknown as TestWindow).ranBlockedCode ?? false);

test("the policy allows WebAssembly but no eval or inline scripts", async ({ request }) => {
  const policy = (await request.get("/")).headers()["content-security-policy"] ?? "";
  const scripts = policy.split(";").map((part) => part.trim()).find((part) => part.startsWith("script-src"));
  expect(scripts).toBe("script-src 'self' 'wasm-unsafe-eval'");
});

test("the login library works under the policy", async ({ page }) => {
  const problems = await recordProblems(page);
  await page.goto("/login");
  await page.getByLabel("User ID").fill("nobody-here");
  await page.getByLabel("Password", { exact: true }).fill("wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("Wrong user name or password.")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  // The failed login is also sent to the server, for the audit log. Chromium notes the 401.
  expect(problems).toEqual([expect.stringContaining("status of 401")]);
});

test("eval is blocked", async ({ page }) => {
  await recordProblems(page);
  await page.goto("/");
  // A string passed to setTimeout is eval run by the page itself, not by the test tool.
  await page.evaluate(() => {
    setTimeout("window.ranBlockedCode = true", 0);
  });
  await expect.poll(() => violations(page)).toContain("script-src eval");
  expect(await ranBlockedCode(page)).toBe(false);
});

test("inline scripts are blocked", async ({ page }) => {
  await recordProblems(page);
  await page.goto("/");
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.ranBlockedCode = true";
    document.head.append(script);
  });
  await expect.poll(() => violations(page)).toContain("script-src-elem inline");
  expect(await ranBlockedCode(page)).toBe(false);
});
