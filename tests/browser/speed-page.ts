// The page that measures the speed. It uses the website's own code and times it with the browser's
// clock. speed.ts opens it in a normal Chromium and reads its console messages.
import { logIn, signUp, type Session } from "./src/api";

const PASSWORD = "Speed-Test-4-Files";
const MIB = 1024 * 1024;

const query = new URLSearchParams(location.search);
const report = (message: object) => console.log(`SPEED ${JSON.stringify(message)}`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function sha256(data: BufferSource): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** The hash of the hashes of each MiB, so a large file is never in memory as a whole. */
async function digestOf(blob: Blob): Promise<string> {
  let hashes = "";
  for (let at = 0; at < blob.size; at += MIB) {
    hashes += await sha256(await blob.slice(at, at + MIB).arrayBuffer());
  }
  return sha256(new TextEncoder().encode(hashes));
}

/** A file on disk, like one that a user chooses. Chromium cannot read a very large one made in memory. */
async function randomFileOnDisk(mib: number): Promise<Blob> {
  const folder = await navigator.storage.getDirectory();
  const handle = await folder.getFileHandle("speed.bin", { create: true });
  const file = await handle.createWritable();
  for (let i = 0; i < mib; i += 1) await file.write(randomFile(1));
  await file.close();
  return handle.getFile();
}

function randomFile(mib: number): Blob {
  const parts: Blob[] = [];
  for (let i = 0; i < mib; i += 1) {
    const bytes = new Uint8Array(MIB);
    for (let at = 0; at < MIB; at += 65536) crypto.getRandomValues(bytes.subarray(at, at + 65536));
    parts.push(new Blob([bytes]));
  }
  return new Blob(parts);
}

/** All pages of a round start at the same moment, which speed.ts writes into a file. */
async function waitForStart(round: number): Promise<void> {
  for (;;) {
    const response = await fetch("/e2e/start.json", { cache: "no-store" });
    // Without the file, the website answers with its start page.
    if (response.headers.get("Content-Type")?.includes("json")) {
      const start = (await response.json()) as { run: string; round: number; at: number };
      if (start.run === query.get("run") && start.round === round) {
        await sleep(start.at - Date.now());
        return;
      }
    }
    await sleep(250);
  }
}

/** Uploads `data`, or takes the only file of the user, and downloads it. Times are in milliseconds. */
async function transfer(session: Session, data: Blob | undefined, digest: string) {
  const times: { upload?: number; download?: number; failure?: string } = {};
  try {
    let id: string | undefined;
    if (data) {
      const start = performance.now();
      id = await session.upload(data, "speed.bin");
      times.upload = performance.now() - start;
    }
    const files = await session.listFiles();
    const file = data ? files.find((listed) => listed.id === id) : files[0];
    if (!file) throw new Error("The file was not listed");
    const start = performance.now();
    const { content } = await session.download(file);
    times.download = performance.now() - start;
    if ((await digestOf(content)) !== digest) throw new Error("The content was not the same");
    if (data && !query.has("keep")) await session.deleteFile(file.id);
  } catch (error) {
    times.failure = String(error);
  }
  return times;
}

async function createAccounts(names: string[]): Promise<void> {
  for (const name of names) {
    const [random = 0] = crypto.getRandomValues(new Uint32Array(1));
    const recovery = await signUp({
      username: name,
      firstName: "Speed",
      lastName: "Test",
      email: `${name}@example.com`,
      phone: `+1555${String(random % 1e7).padStart(7, "0")}`,
      password: PASSWORD,
    });
    const groups = recovery.code.split("-");
    await recovery.confirm(recovery.askedGroups.map((position) => groups[position] ?? ""));
  }
}

async function measure(): Promise<void> {
  const session = await logIn(query.get("user") ?? "", PASSWORD);
  const mib = Number(query.get("mib"));
  const data = mib ? await (query.has("disk") ? randomFileOnDisk(mib) : randomFile(mib)) : undefined;
  const digest = data ? await digestOf(data) : (query.get("digest") ?? "");
  // One transfer that is not counted.
  if (data) {
    const id = await session.upload(new Blob(["warm up"]), "warm-up.txt");
    const file = (await session.listFiles()).find((listed) => listed.id === id);
    if (file) await session.download(file);
    await session.deleteFile(id);
  } else {
    const { failure } = await transfer(session, data, digest);
    if (failure) throw new Error(failure);
  }
  report({ ready: true, digest, controlled: navigator.webdriver });
  for (let round = 1; ; round += 1) {
    await waitForStart(round);
    report(await transfer(session, data, digest));
  }
}

const accounts = query.get("accounts");
try {
  if (accounts) {
    await createAccounts(accounts.split(","));
    report({ ready: true, controlled: navigator.webdriver });
  } else {
    await measure();
  }
} catch (error) {
  report({ failure: String(error) });
}
