import { concat, randomBytes, utf8, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";
import { aesDecrypt, aesEncrypt, labelled } from "./keys";

export const MAX_FOLDER_DEPTH = 20;
const MAX_NAME_LENGTH = 255;
const VERSION = 1;
const NONCE_BYTES = 12;
const BLOCK = 256;
const MAX_BYTES = 4096;

/** False for names that mean another place on a computer, or that no folder can have. */
export function isSafeFolderName(name: string): boolean {
  return (
    name !== "" && name !== "." && name !== ".." && name.length <= MAX_NAME_LENGTH && !/[/\\\0]/.test(name)
  );
}

export function isSafeFolder(folder: unknown): folder is string[] {
  return (
    Array.isArray(folder) &&
    folder.length > 0 &&
    folder.length <= MAX_FOLDER_DEPTH &&
    folder.every((name) => typeof name === "string" && isSafeFolderName(name)) &&
    utf8(JSON.stringify(folder)).length <= MAX_BYTES
  );
}

/**
 * The folder is for the owner only, so it is not part of the details that receivers can open.
 * The key belongs to the user, and the file ID in the additional data keeps the server from
 * moving a file into the folder of another one.
 */
export async function encryptFolder(key: CryptoKey, fileId: string, folder: string[]): Promise<Bytes> {
  if (!isSafeFolder(folder)) throw new Error("This folder is not allowed");
  const json = utf8(JSON.stringify(folder));
  const padded = new Uint8Array(Math.ceil(json.length / BLOCK) * BLOCK).fill(0x20);
  padded.set(json);
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = await aesEncrypt(key, nonce, labelled("folder", fileId), padded);
  return concat(new Uint8Array([VERSION]), nonce, ciphertext);
}

export async function decryptFolder(key: CryptoKey, fileId: string, record: Bytes): Promise<string[]> {
  if (record[0] !== VERSION) throw new IntegrityError("The folder has an unknown version");
  const plaintext = await aesDecrypt(
    key,
    record.slice(1, 1 + NONCE_BYTES),
    labelled("folder", fileId),
    record.slice(1 + NONCE_BYTES),
    "The folder is damaged or belongs to another file",
  );
  let folder: unknown;
  try {
    folder = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
  } catch (cause) {
    throw new IntegrityError("The folder cannot be read", { cause });
  }
  if (!isSafeFolder(folder)) throw new IntegrityError("The folder has a name that is not allowed");
  return folder;
}
