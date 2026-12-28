import { ReedSolomonErasure } from "@digitaldefiance/reed-solomon-erasure.wasm/browser";
import wasmUrl from "@digitaldefiance/reed-solomon-erasure.wasm/wasm?url";
import { beforeAll, describe, expect, test } from "vitest";

import { NotEnoughPiecesError, PIECES, Splitter } from "../../demo/pieces";
import { randomBytes, sha256 } from "../../src/crypto/bytes";

let splitter: Splitter;

beforeAll(async () => {
  splitter = new Splitter(await ReedSolomonErasure.fromUrl(wasmUrl));
});

/** Every choice of nodes with the given number of them. */
const choices = (count: number) =>
  Array.from({ length: 2 ** PIECES }, (_, bits) =>
    Array.from({ length: PIECES }, (_, i) => i).filter((i) => bits & (1 << i)),
  ).filter((nodes) => nodes.length === count);

describe("the pieces of the demo", () => {
  test("there are 10 choices of 3 pieces", () => {
    expect(choices(3)).toHaveLength(10);
  });

  test.each(choices(3))("pieces %i, %i and %i rebuild chunks of every length", async (...nodes) => {
    for (const length of [1, 2, 3, 16, 17, 1000, 4 * 1024 * 1024 + 16]) {
      const chunk = new Uint8Array(length);
      for (let at = 0; at < length; at += 65536) chunk.set(randomBytes(Math.min(65536, length - at)), at);
      const pieces = splitter.split(chunk);
      expect(pieces).toHaveLength(PIECES);
      const rebuilt = splitter.rebuild(pieces.map((piece, i) => (nodes.includes(i) ? piece : undefined)), length);
      expect(rebuilt.length).toBe(length);
      expect(await sha256(rebuilt)).toEqual(await sha256(chunk));
    }
  });

  test.each(choices(2))("pieces %i and %i are not enough", (...nodes) => {
    const pieces = splitter.split(randomBytes(1000));
    const two = pieces.map((piece, i) => (nodes.includes(i) ? piece : undefined));
    expect(() => splitter.rebuild(two, 1000)).toThrow(NotEnoughPiecesError);
  });
});
