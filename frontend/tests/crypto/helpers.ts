import { concat, type Bytes } from "../../src/crypto/bytes";
import { FileEncryptor } from "../../src/crypto/fileEncryptor";
import type { FileAccess } from "../../src/crypto/fileKey";

export const FILE_ID = "00112233-4455-6677-8899-aabbccddeeff";
export const OTHER_FILE_ID = "00112233-4455-6677-8899-aabbccddee00";
export const ALICE = "11111111-2222-3333-4444-555555555555";
export const BOB = "66666666-7777-8888-9999-aaaaaaaaaaaa";
export const CAROL = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff";

export function fromHex(text: string): Bytes {
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

export function changed(bytes: Bytes, index = bytes.length - 1): Bytes {
  const copy = concat(bytes);
  copy[index] = (copy[index] ?? 0) ^ 1;
  return copy;
}

/** Repeatable content that differs in every chunk. */
export function sampleBytes(size: number, seed = 1): Bytes {
  const bytes = new Uint8Array(size);
  let state = seed;
  for (let i = 0; i < size; i += 1) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    bytes[i] = state >>> 16;
  }
  return bytes;
}

export interface EncryptedFile {
  access: FileAccess;
  encryptedDetails: Bytes;
  chunks: Bytes[];
}

export async function encryptFile(
  content: Bytes,
  fileId = FILE_ID,
  name = "notes.txt",
): Promise<EncryptedFile> {
  const file = new Blob([content], { type: "text/plain" });
  const encryptor = await FileEncryptor.create(file, name, fileId);
  const chunks: Bytes[] = [];
  for (let chunk = await encryptor.nextChunk(); chunk; chunk = await encryptor.nextChunk()) {
    chunks.push(chunk);
  }
  return {
    access: await encryptor.finish(),
    encryptedDetails: encryptor.encryptedDetails,
    chunks,
  };
}
