/** The sample people and warnings. All of it is made up. */
import { toBase64Url } from "../../src/api/encoding";
import { createKeyPair, exportPublicKey } from "../../src/crypto/keyPair";
import type { DemoServer } from "./server";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const KILOBYTE = 1024;

const PEOPLE = [
  { username: "felix", firstName: "Felix", lastName: "Brandt", phone: "+12025550141", days: 92 },
  { username: "nora", firstName: "Nora", lastName: "Lind", phone: "+12025550142", days: 71 },
  { username: "iris", firstName: "Iris", lastName: "Moreau", phone: "+12025550143", days: 64 },
  { username: "omar", firstName: "Omar", lastName: "Haddad", phone: "+12025550144", days: 55 },
  { username: "lena", firstName: "Lena", lastName: "Kovac", phone: "+12025550145", days: 40 },
];

/** Nobody can log in as a sample user, but a visitor can share a file with one. */
async function addPeople(server: DemoServer): Promise<ReadonlyMap<string, string>> {
  const ids = new Map<string, string>();
  for (const { username, days, ...details } of PEOPLE) {
    const id = crypto.randomUUID();
    const { keyPair } = await createKeyPair();
    ids.set(username, id);
    server.data.users.set(id, {
      id,
      username,
      role: "user",
      state: username === "omar" ? "disabled" : "active",
      createdAt: new Date(Date.now() - days * DAY).toISOString(),
      publicKey: toBase64Url(await exportPublicKey(keyPair.publicKey)),
      encryptedPrivateKey: "",
      share2: "",
      recoveryProofHash: "",
      recoveryCodeSaved: true,
      logins: {},
      encryptedDetails: null,
      madeUpDetails: { ...details, email: `${username}@example.com` },
      knownKeys: { version: 0, record: null },
      ownLimitBytes: null,
    });
  }
  return ids;
}

interface Burst {
  username: string;
  action: string;
  times: number;
  score: number;
  foundBy: "rule" | "both";
  reason: string;
}

/**
 * The scores and reasons were copied from a run of the real app, in which a script played
 * these three people. No check runs in the demo.
 */
const BURSTS: Burst[] = [
  {
    username: "felix",
    action: "login.failed",
    times: 24,
    score: 79,
    foundBy: "both",
    reason: "24 failed logins in 10 minutes, usual is 24, the rule warns from 10",
  },
  {
    username: "nora",
    action: "file.shared",
    times: 38,
    score: 79,
    foundBy: "both",
    reason: "38 shares in 10 minutes, usual is 1, the rule warns from 15",
  },
  {
    username: "iris",
    action: "file.download_started",
    times: 40,
    score: 63,
    foundBy: "rule",
    reason: "40 downloads in 10 minutes, usual is 2, the rule warns from 28",
  },
];

function addWarnings(server: DemoServer, ids: ReadonlyMap<string, string>): void {
  const { data } = server;
  const windowEnd = Math.floor((Date.now() - 30 * MINUTE) / (10 * MINUTE)) * 10 * MINUTE;
  BURSTS.forEach(({ username, action, times, score, foundBy, reason }, i) => {
    const userId = ids.get(username) ?? "";
    for (let n = 0; n < times; n += 1) {
      const isFile = action.startsWith("file.");
      server.record({
        occurredAt: new Date(windowEnd - 9 * MINUTE + n * 13_000 + i * 1000).toISOString(),
        actorId: isFile ? userId : null,
        action,
        targetId: isFile ? crypto.randomUUID() : userId,
        details: {
          ...(isFile && { size: (80 + ((n * 37) % 400)) * KILOBYTE }),
          ...(action === "file.shared" && { receiver: ids.get("lena") ?? "" }),
        },
      });
    }
    data.warnings.push({
      id: i + 1,
      userId,
      username,
      windowEnd: new Date(windowEnd).toISOString(),
      score,
      foundBy,
      reason,
      state: "open",
      closedBy: null,
      closedAt: null,
    });
  });
  data.log.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  data.log.forEach((entry, i) => (entry.id = i + 1));
}

export async function addSamples(server: DemoServer): Promise<void> {
  addWarnings(server, await addPeople(server));
}
