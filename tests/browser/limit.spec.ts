// nginx keeps each chunk in memory while it arrives, so it must refuse more than a few at once.
import { connect, type Socket } from "node:net";

import { expect, test } from "@playwright/test";

const LIMIT = 16;
const CHUNK_BYTES = 4 * 1024 * 1024 + 16;
const NO_ID = "00000000-0000-0000-0000-000000000000";

/** Sends a chunk without its last byte, so nginx has to keep it. Nobody is logged in. */
function holdChunk(): { socket: Socket; answer: Promise<string> } {
  const socket = connect(8090, "127.0.0.1");
  const answer = new Promise<string>((done) => {
    socket.on("data", (data) => {
      done(data.toString().split("\r\n")[0] ?? "");
    });
    socket.on("error", (error) => {
      done(error.message);
    });
    setTimeout(done, 3000, "held");
  });
  socket.write(
    `PUT /api/uploads/${NO_ID}/chunks/0 HTTP/1.1\r\nHost: localhost:8090\r\n` +
      `Content-Length: ${String(CHUNK_BYTES)}\r\n\r\n`,
  );
  socket.write(Buffer.alloc(CHUNK_BYTES - 1));
  return { socket, answer };
}

test("too many chunks at once are refused, and nginx keeps running", async ({ request }) => {
  const chunks = Array.from({ length: 40 }, holdChunk);
  const answers = await Promise.all(chunks.map(({ answer }) => answer));
  const refused = "HTTP/1.1 503 Service Temporarily Unavailable";
  expect(answers.filter((answer) => answer === "held")).toHaveLength(LIMIT);
  expect(answers.filter((answer) => answer === refused)).toHaveLength(chunks.length - LIMIT);

  // Downloads share the limit. Everything else still works.
  const download = `/api/files/${NO_ID}/chunks/0`;
  expect((await request.get(download)).status()).toBe(503);
  expect((await request.get("/api/health/live")).status()).toBe(200);

  for (const { socket } of chunks) socket.destroy();
  await expect.poll(async () => (await request.get(download)).status()).toBe(401);
});
