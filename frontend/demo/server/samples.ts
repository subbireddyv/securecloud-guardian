/** The sample people, files and warnings. All of it is made up. */
import { Session, type Role } from "../../src/api/session";
import { toBase64Url } from "../../src/api/encoding";
import { createKeyPair, exportPublicKey } from "../../src/crypto/keyPair";
import { createMasterKey } from "../../src/crypto/masterKey";
import { recordKey } from "../../src/crypto/records";
import type { DemoServer } from "./server";

const SESSION_SECONDS = 12 * 60 * 60;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const KILOBYTE = 1024;

type Keys = ConstructorParameters<typeof Session>[1];

/** The accounts that a visitor can open. Their keys stay on this side, away from the server. */
export class SampleAccounts {
  readonly #server: DemoServer;
  readonly #keys = new Map<string, Keys>();

  constructor(server: DemoServer) {
    this.#server = server;
  }

  /** Does what a sign-up does, but without a password and a recovery code. */
  async add(username: string, role: Role, ageDays: number, state: "active" | "disabled" = "active"): Promise<string> {
    const id = crypto.randomUUID();
    const { keyPair } = await createKeyPair();
    const masterKey = createMasterKey();
    this.#keys.set(username, {
      keyPair,
      knownKeysKey: await recordKey("known-keys", masterKey, id),
      folderKey: await recordKey("folder", masterKey, id),
    });
    this.#server.database.users.set(id, {
      id,
      username,
      role,
      state,
      createdAt: new Date(Date.now() - ageDays * DAY).toISOString(),
      publicKey: toBase64Url(await exportPublicKey(keyPair.publicKey)),
      knownKeys: { version: 0, record: null },
      ownLimitBytes: null,
    });
    return id;
  }

  /** Undefined if an admin has disabled the account. */
  open(username: string): Session | undefined {
    const keys = this.#keys.get(username);
    const user = this.#server.logIn(username);
    return user && keys && new Session({ ...user, userId: user.id, sessionSeconds: SESSION_SECONDS }, keys);
  }
}

const RECIPE = `Lemon pasta for two

200 g spaghetti, 1 lemon, 40 g butter, 50 g hard cheese, black pepper.
Boil the pasta. Melt the butter with lemon juice and a cup of pasta water.
Mix everything, then add the cheese and pepper.
`;

const PLAN = `Weekend plan

Saturday: train at 9:10, walk around the lake, dinner at seven.
Sunday: market in the morning, train home at 16:40.
`;

/** Uses the website's own upload and sharing code, so these files are really encrypted. */
async function addFiles(accounts: SampleAccounts): Promise<void> {
  const text = (content: string) => new Blob([content], { type: "text/plain" });
  const maya = accounts.open("maya");
  await maya?.upload(text(PLAN), "weekend-plan.txt");
  await maya?.logOut();

  const tom = accounts.open("tom");
  const recipe = await tom?.upload(text(RECIPE), "lemon-pasta.txt");
  const file = (await tom?.listFiles())?.find(({ id }) => id === recipe);
  if (tom && file) await tom.share(file, await tom.findPerson("maya"));
  await tom?.logOut();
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
  const { database } = server;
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
    database.warnings.push({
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
  database.log.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

export async function addSamples(server: DemoServer): Promise<SampleAccounts> {
  const accounts = new SampleAccounts(server);
  const ids = new Map<string, string>();
  for (const [name, days] of [["felix", 92], ["nora", 71], ["iris", 64], ["lena", 40]] as const) {
    ids.set(name, await accounts.add(name, "user", days));
  }
  await accounts.add("omar", "user", 55, "disabled");
  await accounts.add("admin", "admin", 93);
  await accounts.add("maya", "user", 3);
  await accounts.add("tom", "user", 2);
  addWarnings(server, ids);
  await addFiles(accounts);
  return accounts;
}
