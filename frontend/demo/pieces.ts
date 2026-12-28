import { ReedSolomonErasure } from "@digitaldefiance/reed-solomon-erasure.wasm/browser";

import type { Bytes } from "../src/crypto/bytes";

const DATA = 3;
const SPARE = 2;
export const PIECES = DATA + SPARE;

export class NotEnoughPiecesError extends Error {
  override name = "NotEnoughPiecesError";
}

/** Splits an encrypted chunk into five pieces, and rebuilds it from any three. */
export class Splitter {
  readonly #code: ReedSolomonErasure;

  constructor(code: ReedSolomonErasure) {
    this.#code = code;
  }

  split(chunk: Bytes): Bytes[] {
    const length = Math.ceil(chunk.length / DATA);
    const all = new Uint8Array(length * PIECES);
    all.set(chunk);
    this.#check(this.#code.encode(all, DATA, SPARE));
    return Array.from({ length: PIECES }, (_, i) => all.slice(i * length, (i + 1) * length));
  }

  /** The pieces are in the order of the nodes, with a gap for each one that cannot be used. */
  rebuild(pieces: (Bytes | undefined)[], chunkLength: number): Bytes {
    const present = Array.from({ length: PIECES }, (_, i) => pieces[i] !== undefined);
    if (present.filter(Boolean).length < DATA) throw new NotEnoughPiecesError("Three pieces are needed");
    const length = Math.ceil(chunkLength / DATA);
    const all = new Uint8Array(length * PIECES);
    pieces.forEach((piece, i) => {
      if (piece) all.set(piece, i * length);
    });
    this.#check(this.#code.reconstruct(all, DATA, SPARE, present));
    return all.slice(0, chunkLength);
  }

  #check(result: number): void {
    if (result !== ReedSolomonErasure.RESULT_OK) {
      throw new Error(`Reed-Solomon failed: ${ReedSolomonErasure.getResultMessage(result)}`);
    }
  }
}
