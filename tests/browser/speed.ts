// Speed measurements. They are not part of the checks: scripts/measure.ps1 runs them in a copy
// of the app. Each step adds its results to /state/speed.json.
//
// No test tool controls the browser here, because that makes uploads much slower. This program
// only starts a normal Chromium and reads the times that the page writes to the console.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

import { chromium } from "@playwright/test";

// Only the path of the installed browser is taken from the test tool.
const CHROMIUM = chromium.executablePath();
const FLAGS = [
  "--headless",
  // A container does not allow Chromium's own sandbox.
  "--no-sandbox",
  "--no-first-run",
  // No updates or other downloads of the browser itself during the measurement.
  "--disable-background-networking",
  "--disable-component-update",
  // Writes the messages of the page to stderr.
  "--enable-logging=stderr",
];
const RESULTS = "/state/speed.json";
const KEPT = "/state/kept.txt";
const PEOPLE = Array.from({ length: 10 }, (_, i) => `speed-${String(i)}`);
const LONGEST_WAIT_MS = 5 * 60_000;

interface Attempt {
  upload?: number;
  download?: number;
  failure?: string;
}

interface Message extends Attempt {
  ready?: boolean;
  digest?: string;
  controlled?: boolean;
}

interface OpenPage {
  digest: string;
  /** Why the page could not start. */
  problem?: string;
  next: () => Promise<Message>;
  close: () => void;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function save(key: string, value: unknown): void {
  const all = existsSync(RESULTS) ? (JSON.parse(readFileSync(RESULTS, "utf8")) as object) : {};
  writeFileSync(RESULTS, JSON.stringify({ ...all, [key]: value }, null, 2));
}

/** Opens the measuring page in a new browser with an own profile, and waits until it is ready. */
async function openPage(query: Record<string, string>): Promise<OpenPage> {
  const address = `http://localhost:8090/e2e/speed.html?${new URLSearchParams(query).toString()}`;
  const profile = mkdtempSync("/tmp/profile-");
  const browser = spawn(CHROMIUM, [...FLAGS, `--user-data-dir=${profile}`, address], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  const waiting: Message[] = [];
  const otherLines: string[] = [];
  let failure: string | undefined;
  let wake = () => {};
  createInterface({ input: browser.stderr }).on("line", (line) => {
    const found = /"SPEED (\{.*\})", source: /.exec(line)?.[1];
    if (found) waiting.push(JSON.parse(found) as Message);
    else otherLines.push(line);
    wake();
  });
  browser.on("exit", (code, signal) => {
    failure ??= `The browser stopped (${String(code ?? signal)})`;
    wake();
  });

  // After a crash or a timeout this page stays broken, and every later round counts as failed.
  const next = async (): Promise<Message> => {
    const end = Date.now() + LONGEST_WAIT_MS;
    while (waiting.length === 0 && !failure) {
      const left = end - Date.now();
      if (left <= 0) {
        failure = `No answer from the page for ${String(LONGEST_WAIT_MS / 1000)} seconds`;
        console.log(otherLines.slice(-20).join("\n"));
        break;
      }
      await Promise.race([new Promise<void>((done) => (wake = done)), sleep(Math.min(left, 1000))]);
    }
    return waiting.shift() ?? { failure };
  };

  const first = await next();
  if (first.ready && first.controlled !== false) throw new Error("A test tool controls this browser");
  if (!first.ready) failure = `The page did not start: ${first.failure ?? "unknown"}`;
  return { digest: first.digest ?? "", problem: failure, next, close: () => browser.kill() };
}

/** All pages start each round at the same moment. Results are saved after every round. */
async function measure(
  key: string,
  repeats: number,
  users: string[],
  query: Record<string, string>,
): Promise<{ rounds: Attempt[][]; digest: string }> {
  const run = String(Date.now());
  const pages: OpenPage[] = [];
  for (const user of users) pages.push(await openPage({ ...query, user, run }));
  const rounds: Attempt[][] = [];
  for (let round = 1; round <= repeats; round += 1) {
    // The server deletes the pieces of the last file in the background.
    await sleep(2000);
    // Renamed, so a page can never read half a file.
    writeFileSync("/state/start.tmp", JSON.stringify({ run, round, at: Date.now() + 1000 }));
    renameSync("/state/start.tmp", "/state/start.json");
    const attempts = await Promise.all(pages.map((page) => page.next()));
    console.log(key, round, JSON.stringify(attempts));
    rounds.push(attempts);
    save(key, rounds);
  }
  for (const page of pages) page.close();
  return { rounds, digest: pages[0]?.digest ?? "" };
}

function stopOnFailure(rounds: Attempt[][]): void {
  const failed = rounds.flat().find((attempt) => attempt.failure);
  if (failed) throw new Error(failed.failure);
}

const [name = "", label = ""] = process.argv.slice(2);
const steps: Record<string, () => Promise<void>> = {
  setup: async () => {
    cpSync("/client", "/state", { recursive: true });
    const page = await openPage({ accounts: PEOPLE.join(",") });
    if (page.problem) throw new Error(page.problem);
    page.close();
    save("browser", execFileSync(CHROMIUM, ["--version"], { encoding: "utf8" }).trim());
  },
  sizes: async () => {
    for (const [mib, repeats] of [[1, 10], [10, 10], [100, 5], [512, 5]] as const) {
      await measure(`${String(mib)} MiB`, repeats, ["speed-0"], { mib: String(mib) });
    }
  },
  users: async () => {
    const count = Number(label);
    await measure(`${label} users`, 5, PEOPLE.slice(0, count), { mib: "10" });
  },
  // A file that stays, for the downloads in the next step.
  keep: async () => {
    const { rounds, digest } = await measure("kept file", 1, ["speed-1"], { mib: "100", keep: "yes" });
    stopOnFailure(rounds);
    writeFileSync(KEPT, digest);
  },
  kept: async () => {
    await measure(label, 5, ["speed-1"], { digest: readFileSync(KEPT, "utf8") });
  },
  // More files for the repair.
  fill: async () => {
    const { rounds } = await measure("files for the repair", 4, ["speed-2"], { mib: "100", keep: "yes" });
    stopOnFailure(rounds);
  },
};

const step = steps[name];
if (!step) throw new Error(`Unknown step: ${name}`);
await step();
const memory = (file: string) => readFileSync(`/sys/fs/cgroup/memory.${file}`, "utf8").trim();
save(`memory of the browsers, ${`${name} ${label}`.trim()}`, {
  peak_mib: Math.ceil(Number(memory("peak")) / 1024 ** 2),
  limit_mib: Number(memory("max")) / 1024 ** 2,
  out_of_memory_kills: Number(/oom_kill (\d+)/.exec(memory("events"))?.[1]),
});
process.exit();
