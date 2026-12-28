import { ReedSolomonErasure } from "@digitaldefiance/reed-solomon-erasure.wasm/browser";
import wasmUrl from "@digitaldefiance/reed-solomon-erasure.wasm/wasm?url";

import { Splitter } from "./pieces";
import { addSamples, type SampleAccounts } from "./server/samples";
import { DemoServer, healthReply } from "./server/server";

export let server: DemoServer;
export let accounts: SampleAccounts;

/** From here on, a request of the website to /api is answered in this page and never sent. */
function answerRequests(): void {
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return realFetch(input, init);
    if (input !== "/api/health/ready") return server.fetch(input.slice("/api".length), init);
    return Promise.resolve(healthReply(server));
  };
}

export async function startDemo(): Promise<void> {
  server = new DemoServer(new Splitter(await ReedSolomonErasure.fromUrl(wasmUrl)));
  answerRequests();
  accounts = await addSamples(server);
  server.waits = true;
}
