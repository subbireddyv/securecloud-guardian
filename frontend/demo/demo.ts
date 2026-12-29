import { ReedSolomonErasure } from "@digitaldefiance/reed-solomon-erasure.wasm/browser";
import wasmUrl from "@digitaldefiance/reed-solomon-erasure.wasm/wasm?url";

import { signUp } from "../src/api";
import { Splitter } from "./pieces";
import { addSamples } from "./server/samples";
import { DemoServer, healthReply } from "./server/server";
import { Store } from "./server/store";

/** The same for every visitor, and shown in README.md. It opens only data in this browser. */
export const DEMO_ADMIN = { username: "admin", password: "Demo@Cloud2026" };

const LOCK = "securecloud-guardian-demo";
/** A page that is being reloaded needs a moment to give the lock back. */
const LOCK_WAIT_MS = 3000;

export let server: DemoServer;

export class OtherTabError extends Error {
  override name = "OtherTabError";
}

/** Two tabs would overwrite each other's data. The browser frees the lock with the page. */
async function takeLock(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    navigator.locks
      .request(LOCK, { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, () => {
        resolve();
        return new Promise(() => undefined);
      })
      .catch(() => {
        reject(new OtherTabError("The demo is open in another tab"));
      });
  });
}

/** From here on, a request of the website to /api is answered in this page and never sent. */
function answerRequests(): void {
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return realFetch(input, init);
    if (input !== "/api/health/ready") return server.fetch(input.slice("/api".length), init);
    return Promise.resolve(healthReply(server));
  };
}

/** Signs up like everybody else, so the demo admin logs in with the real login code. */
async function addAdmin(): Promise<void> {
  const { token } = await server.createInvite("admin", null);
  const details = { firstName: "Demo", lastName: "Admin" };
  const { code, askedGroups, confirm } = await signUp({ ...DEMO_ADMIN, ...details, inviteToken: token });
  const groups = code.split("-");
  await confirm(askedGroups.map((position) => groups[position] ?? ""));
  const admin = server.findUser(DEMO_ADMIN.username);
  if (!admin) throw new Error("The demo admin was not made");
  admin.madeUpDetails = { ...details, email: null, phone: null };
  server.data.adminId = admin.id;
  server.data.invites.clear();
}

export async function startDemo(): Promise<void> {
  await takeLock();
  const splitter = new Splitter(await ReedSolomonErasure.fromUrl(wasmUrl));
  server = await DemoServer.open(await Store.open(), splitter);
  answerRequests();
  if (server.data.isComplete) return;
  await addSamples(server);
  await addAdmin();
  server.data.isComplete = true;
  await server.save();
}
